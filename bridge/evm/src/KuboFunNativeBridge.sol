// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Minimal Starknet Core interface used for native Ethereum <-> Starknet messaging.
interface IStarknetCore {
    function sendMessageToL2(
        uint256 toAddress,
        uint256 selector,
        uint256[] calldata payload
    ) external payable returns (bytes32);

    function consumeMessageFromL2(
        uint256 fromAddress,
        uint256[] calldata payload
    ) external returns (bytes32);
}

interface IERC20Bridge {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 value) external returns (bool);
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/// @title KuboFunNativeBridge
/// @notice Ethereum escrow endpoint for KuboFun's native Starknet L1/L2 messaging route.
/// @dev This contract is deliberately dependency-free. Only explicitly mapped, standard
///      ERC-20 assets are supported. Fee-on-transfer/rebasing tokens are rejected at lock time.
contract KuboFunNativeBridge {
    uint256 public constant MAX_FELT = (uint256(1) << 251) - 1;

    struct Asset {
        uint256 starknetToken;
        bool enabled;
    }

    IStarknetCore public immutable starknetCore;
    address public admin;
    address public pendingAdmin;
    uint256 public starknetBridge;
    uint256 public depositSelector;
    bool public paused;
    uint256 public nextNonce;

    mapping(address => Asset) public assets;
    mapping(uint256 => address) public l1TokenForStarknetToken;
    mapping(bytes32 => bool) public consumedMessages;
    mapping(address => uint256) public lockedTotals;
    mapping(address => uint256) public releasedTotals;
    uint256 private _entered = 1;

    modifier nonReentrant() {
        if (_entered != 1) revert Unauthorized();
        _entered = 2;
        _;
        _entered = 1;
    }

    event AssetConfigured(address indexed l1Token, uint256 indexed starknetToken, bool enabled);
    event StarknetEndpointConfigured(uint256 indexed bridge, uint256 indexed depositSelector);
    event AdminTransferStarted(address indexed currentAdmin, address indexed pendingAdmin);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);
    event PauseChanged(bool paused);
    event Locked(
        address indexed sender,
        address indexed l1Token,
        uint256 indexed starknetToken,
        uint256 amount,
        uint256 starknetRecipient,
        uint256 nonce,
        bytes32 coreMessageHash
    );
    event Released(
        address indexed recipient,
        address indexed l1Token,
        uint256 indexed starknetToken,
        uint256 amount,
        uint256 nonce,
        bytes32 coreMessageHash
    );

    error Unauthorized();
    error ZeroAddress();
    error InvalidValue();
    error InvalidFelt();
    error Paused();
    error UnsupportedAsset();
    error TransferFailed();
    error FeeOnTransferUnsupported();
    error MessageAlreadyConsumed();
    error InvalidMessage();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert Unauthorized();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor(address core, uint256 l2Bridge, uint256 l2DepositSelector, address initialAdmin) {
        if (core == address(0) || initialAdmin == address(0)) revert ZeroAddress();
        if (l2Bridge == 0 || l2Bridge > MAX_FELT || l2DepositSelector == 0 || l2DepositSelector > MAX_FELT) {
            revert InvalidFelt();
        }
        starknetCore = IStarknetCore(core);
        starknetBridge = l2Bridge;
        depositSelector = l2DepositSelector;
        admin = initialAdmin;
    }

    function configureAsset(address l1Token, uint256 l2Token, bool enabled) external onlyAdmin {
        if (l1Token == address(0)) revert ZeroAddress();
        if (l2Token == 0 || l2Token > MAX_FELT) revert InvalidFelt();

        uint256 previousL2Token = assets[l1Token].starknetToken;
        if (
            previousL2Token != 0 &&
            (previousL2Token != l2Token || !enabled) &&
            IERC20Bridge(l1Token).balanceOf(address(this)) != 0
        ) revert InvalidValue();
        if (previousL2Token != 0 && l1TokenForStarknetToken[previousL2Token] == l1Token) {
            delete l1TokenForStarknetToken[previousL2Token];
        }

        if (enabled) {
            address existing = l1TokenForStarknetToken[l2Token];
            if (existing != address(0) && existing != l1Token) revert InvalidValue();
            l1TokenForStarknetToken[l2Token] = l1Token;
        }
        assets[l1Token] = Asset({starknetToken: l2Token, enabled: enabled});
        emit AssetConfigured(l1Token, l2Token, enabled);
    }

    function configureStarknetEndpoint(uint256 l2Bridge, uint256 l2DepositSelector) external onlyAdmin {
        if (l2Bridge == 0 || l2Bridge > MAX_FELT || l2DepositSelector == 0 || l2DepositSelector > MAX_FELT) {
            revert InvalidFelt();
        }
        starknetBridge = l2Bridge;
        depositSelector = l2DepositSelector;
        emit StarknetEndpointConfigured(l2Bridge, l2DepositSelector);
    }

    function setPaused(bool value) external onlyAdmin {
        paused = value;
        emit PauseChanged(value);
    }

    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        pendingAdmin = newAdmin;
        emit AdminTransferStarted(admin, newAdmin);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert Unauthorized();
        address previous = admin;
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminTransferred(previous, msg.sender);
    }

    /// @notice Escrow ERC-20 on Ethereum and send a native L1->L2 message.
    /// @param l1Token ERC-20 token address on Ethereum.
    /// @param amount Exact token amount in the L1 token's smallest units.
    /// @param starknetRecipient Recipient contract/account felt on Starknet.
    function lockToStarknet(
        address l1Token,
        uint256 amount,
        uint256 starknetRecipient
    ) external payable whenNotPaused nonReentrant returns (uint256 nonce) {
        Asset memory asset = assets[l1Token];
        if (!asset.enabled) revert UnsupportedAsset();
        if (amount == 0 || starknetRecipient == 0 || starknetRecipient > MAX_FELT) revert InvalidValue();

        uint256 beforeBalance = IERC20Bridge(l1Token).balanceOf(address(this));
        _safeTransferFrom(l1Token, msg.sender, address(this), amount);
        uint256 received = IERC20Bridge(l1Token).balanceOf(address(this)) - beforeBalance;
        if (received != amount) revert FeeOnTransferUnsupported();

        nonce = ++nextNonce;
        uint256[] memory payload = new uint256[](5);
        payload[0] = uint256(uint160(l1Token));
        payload[1] = asset.starknetToken;
        payload[2] = starknetRecipient;
        payload[3] = amount;
        payload[4] = nonce;

        bytes32 messageHash = starknetCore.sendMessageToL2{value: msg.value}(
            starknetBridge,
            depositSelector,
            payload
        );
        lockedTotals[l1Token] += amount;
        emit Locked(msg.sender, l1Token, asset.starknetToken, amount, starknetRecipient, nonce, messageHash);
    }

    /// @notice Consume a genuine L2->L1 message and release escrowed ERC-20.
    /// @dev L2 message payload must be [l1TokenAddress, starknetToken, recipient, amount, nonce].
    function releaseFromStarknet(
        address l1Token,
        uint256 starknetToken,
        address recipient,
        uint256 amount,
        uint256 nonce
    ) external whenNotPaused nonReentrant {
        Asset memory asset = assets[l1Token];
        if (
            !asset.enabled || asset.starknetToken != starknetToken ||
            l1TokenForStarknetToken[starknetToken] != l1Token
        ) revert UnsupportedAsset();
        if (recipient == address(0) || amount == 0 || nonce == 0) revert InvalidValue();

        uint256[] memory payload = new uint256[](5);
        payload[0] = uint256(uint160(l1Token));
        payload[1] = starknetToken;
        payload[2] = uint256(uint160(recipient));
        payload[3] = amount;
        payload[4] = nonce;

        bytes32 messageHash = starknetCore.consumeMessageFromL2(starknetBridge, payload);
        if (consumedMessages[messageHash]) revert MessageAlreadyConsumed();
        consumedMessages[messageHash] = true;

        releasedTotals[l1Token] += amount;
        _safeTransfer(l1Token, recipient, amount);
        emit Released(recipient, l1Token, starknetToken, amount, nonce, messageHash);
    }

    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20Bridge.transfer.selector, to, amount)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20Bridge.transferFrom.selector, from, to, amount)
        );
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
