// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {KuboFunValidatorBridge, IKuboBridgeERC20} from "../src/KuboFunValidatorBridge.sol";

interface VmBridge {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function prank(address sender) external;
}

contract ValidatorMockToken is IKuboBridgeERC20 {
    mapping(address => uint256) public override balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount; return true;
    }
    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "balance");
        balanceOf[msg.sender] -= amount; balanceOf[to] += amount; return true;
    }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        require(balanceOf[from] >= amount && allowance[from][msg.sender] >= amount, "funds");
        allowance[from][msg.sender] -= amount; balanceOf[from] -= amount; balanceOf[to] += amount; return true;
    }
}

contract KuboFunValidatorBridgeTest {
    VmBridge private constant vm = VmBridge(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant KEY1 = 0xA11CE;
    uint256 private constant KEY2 = 0xB0B;
    uint256 private constant KEY3 = 0xCAFE;
    uint256 private constant SOURCE_CHAIN = 11155111;
    address private sourceBridge = address(0x123456);
    KuboFunValidatorBridge private bridge;
    ValidatorMockToken private token;
    address private user = address(0xABCD);

    function setUp() public {
        address[] memory validators = new address[](3);
        validators[0] = vm.addr(KEY1);
        validators[1] = vm.addr(KEY2);
        validators[2] = vm.addr(KEY3);
        bridge = new KuboFunValidatorBridge(address(this), validators, 2);
        bridge.setRemoteBridge(SOURCE_CHAIN, sourceBridge);
        token = new ValidatorMockToken();
        bridge.setAsset(SOURCE_CHAIN, address(0x7777), address(token), true);
        bridge.setAsset(SOURCE_CHAIN, address(0x8888), address(token), true);
        token.mint(address(this), 1_000_000);
        token.approve(address(bridge), type(uint256).max);
    }


    function testCanonicalV1DigestMatchesSharedVector() public view {
        bytes32 digest = bridge.transferDigest(
            1,
            address(0x1111111111111111111111111111111111111111),
            8453,
            address(0x2222222222222222222222222222222222222222),
            address(0x3333333333333333333333333333333333333333),
            address(0x4444444444444444444444444444444444444444),
            address(0x5555555555555555555555555555555555555555),
            1 ether,
            7
        );
        require(digest == 0x6d71506025f5bdeeb68d264c808810980318cc6b164361cc165c4de8c5c8649f, "protocol vector mismatch");
    }

    function testLockEscrowsTokens() public {
        bytes32 transferId = bridge.lock(address(token), 50_000, SOURCE_CHAIN, address(0x8888), user);
        require(transferId != bytes32(0), "id");
        require(token.balanceOf(address(bridge)) == 50_000, "escrow");
    }

    function testReleaseRequiresQuorumAndPreventsReplay() public {
        uint256 amount = 20_000;
        uint256 nonce = 7;
        bytes32 digest = sha256(abi.encodePacked(
            bytes("KUBOFUN_NATIVE_BRIDGE_V1"),
            uint64(SOURCE_CHAIN),
            bytes32(uint256(uint160(sourceBridge))),
            uint64(block.chainid),
            bytes32(uint256(uint160(address(bridge)))),
            bytes32(uint256(uint160(address(0x7777)))),
            bytes32(uint256(uint160(address(token)))),
            bytes32(uint256(uint160(user))),
            amount,
            uint64(nonce)
        ));
        bytes32 signedDigest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        bytes[] memory signatures = new bytes[](2);
        (uint8 v1, bytes32 r1, bytes32 s1) = vm.sign(KEY1, signedDigest);
        (uint8 v2, bytes32 r2, bytes32 s2) = vm.sign(KEY2, signedDigest);
        bytes memory sig1 = abi.encodePacked(r1, s1, v1);
        bytes memory sig2 = abi.encodePacked(r2, s2, v2);
        if (vm.addr(KEY1) < vm.addr(KEY2)) { signatures[0] = sig1; signatures[1] = sig2; }
        else { signatures[0] = sig2; signatures[1] = sig1; }

        token.mint(address(bridge), amount);
        bridge.release(SOURCE_CHAIN, address(0x7777), address(token), user, amount, nonce, signatures);
        require(token.balanceOf(user) == amount, "release");

        (bool ok,) = address(bridge).call(abi.encodeCall(
            bridge.release, (SOURCE_CHAIN, address(0x7777), address(token), user, amount, nonce, signatures)
        ));
        require(!ok, "replay accepted");
    }

    function testPauseBlocksLock() public {
        bridge.setPaused(true);
        (bool ok,) = address(bridge).call(abi.encodeCall(
            bridge.lock, (address(token), 1, SOURCE_CHAIN, address(0x8888), user)
        ));
        require(!ok, "paused lock");
    }
}
