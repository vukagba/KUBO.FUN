// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {KuboFunNativeBridge, IStarknetCore} from "../src/KuboFunNativeBridge.sol";

contract MockBridgeToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        return true;
    }
    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        return true;
    }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount, "balance");
        require(allowance[from][msg.sender] >= amount, "allowance");
        allowance[from][msg.sender] -= amount;
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        return true;
    }
}

contract MockStarknetCore is IStarknetCore {
    bytes32 public expectedMessage;
    bool public messageAvailable;
    uint256 public lastToAddress;
    uint256 public lastSelector;
    uint256[] private _lastPayload;

    function sendMessageToL2(
        uint256 toAddress,
        uint256 selector,
        uint256[] calldata payload
    ) external payable returns (bytes32) {
        lastToAddress = toAddress;
        lastSelector = selector;
        delete _lastPayload;
        for (uint256 i; i < payload.length; ++i) _lastPayload.push(payload[i]);
        return keccak256(abi.encode(toAddress, selector, payload));
    }

    function setExpectedMessage(uint256 fromAddress, uint256[] calldata payload) external {
        expectedMessage = keccak256(abi.encode(fromAddress, payload));
        messageAvailable = true;
    }

    function consumeMessageFromL2(
        uint256 fromAddress,
        uint256[] calldata payload
    ) external returns (bytes32) {
        bytes32 actual = keccak256(abi.encode(fromAddress, payload));
        require(messageAvailable && actual == expectedMessage, "invalid core message");
        messageAvailable = false;
        return actual;
    }
}

contract KuboFunNativeBridgeTest {
    uint256 private constant L2_BRIDGE = 123;
    uint256 private constant DEPOSIT_SELECTOR = 456;
    uint256 private constant L2_TOKEN = 789;

    MockStarknetCore private core;
    MockBridgeToken private token;
    KuboFunNativeBridge private bridge;

    function setUp() public {
        core = new MockStarknetCore();
        token = new MockBridgeToken();
        bridge = new KuboFunNativeBridge(address(core), L2_BRIDGE, DEPOSIT_SELECTOR, address(this));
        bridge.configureAsset(address(token), L2_TOKEN, true);
        token.mint(address(this), 1_000_000);
        token.approve(address(bridge), type(uint256).max);
    }

    function testLockEscrowsAndSendsNativeMessage() public {
        uint256 nonce = bridge.lockToStarknet(address(token), 250_000, 987654);
        require(nonce == 1, "nonce");
        require(token.balanceOf(address(bridge)) == 250_000, "escrow");
        require(token.balanceOf(address(this)) == 750_000, "sender balance");
        require(core.lastToAddress() == L2_BRIDGE, "destination bridge");
        require(core.lastSelector() == DEPOSIT_SELECTOR, "deposit selector");
        require(bridge.lockedTotals(address(token)) == 250_000, "locked total");
    }

    function testReleaseRequiresAndConsumesCoreMessage() public {
        token.mint(address(bridge), 100_000);
        uint256[] memory payload = new uint256[](5);
        payload[0] = uint256(uint160(address(token)));
        payload[1] = L2_TOKEN;
        payload[2] = uint256(uint160(address(this)));
        payload[3] = 40_000;
        payload[4] = 1;
        core.setExpectedMessage(L2_BRIDGE, payload);

        bridge.releaseFromStarknet(address(token), L2_TOKEN, address(this), 40_000, 1);
        require(token.balanceOf(address(this)) == 1_040_000, "released balance");
        require(bridge.releasedTotals(address(token)) == 40_000, "released total");
        require(!core.messageAvailable(), "message not consumed");
    }

    function testPauseBlocksLock() public {
        bridge.setPaused(true);
        (bool ok,) = address(bridge).call(
            abi.encodeCall(bridge.lockToStarknet, (address(token), 1, 1234))
        );
        require(!ok, "paused lock unexpectedly succeeded");
    }

    function testUnmappedAssetCannotLock() public {
        MockBridgeToken other = new MockBridgeToken();
        other.mint(address(this), 10);
        other.approve(address(bridge), 10);
        (bool ok,) = address(bridge).call(
            abi.encodeCall(bridge.lockToStarknet, (address(other), 10, 1234))
        );
        require(!ok, "unmapped token unexpectedly succeeded");
    }
}
