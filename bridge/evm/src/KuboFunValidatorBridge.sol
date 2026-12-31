// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IKuboBridgeERC20 {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

/// @title KuboFunValidatorBridge
/// @notice Validator-attested escrow endpoint for EVM chains without native Starknet messaging.
/// @dev Deploy one instance per supported EVM chain. Configure the remote bridge and asset
///      mappings independently on each side. Validators must attest only after source finality.
contract KuboFunValidatorBridge {
    uint256 private constant SECP256K1_HALF_N =
        0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    address public admin;
    address public pendingAdmin;
    bool public paused;
    uint256 public quorum;
    uint256 public nextNonce;

    mapping(address => bool) public validators;
    uint256 public validatorCount;
    mapping(uint256 => address) public remoteBridge;
    mapping(uint256 => mapping(address => address)) public localTokenForRemoteToken;
    mapping(uint256 => mapping(address => bool)) public assetEnabled;
    mapping(bytes32 => bool) public consumedTransfers;
    mapping(address => uint256) public lockedTotals;
    mapping(address => uint256) public releasedTotals;

    error Unauthorized();
    error InvalidConfiguration();
    error Paused();
    error UnsupportedAsset();
    error TransferFailed();
    error FeeOnTransferUnsupported();
    error InvalidSignatures();
    error Replay();
    error InvalidTransfer();

    event ValidatorUpdated(address indexed validator, bool enabled);
    event QuorumUpdated(uint256 quorum);
    event RemoteBridgeUpdated(uint256 indexed chainId, address indexed bridge);
    event AssetUpdated(uint256 indexed remoteChainId, address indexed remoteToken, address indexed localToken, bool enabled);
    event PauseUpdated(bool paused);
    event AdminTransferStarted(address indexed pendingAdmin);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);
    event Locked(bytes32 indexed transferId, uint256 indexed destinationChainId, address indexed sender, address localToken, address remoteToken, address recipient, uint256 amount, uint256 nonce);
    event Released(bytes32 indexed transferId, uint256 indexed sourceChainId, address indexed recipient, address localToken, address sourceToken, uint256 amount, uint256 nonce);

    modifier onlyAdmin() {
        if (msg.sender != admin) revert Unauthorized();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    constructor(address initialAdmin, address[] memory initialValidators, uint256 initialQuorum) {
        if (initialAdmin == address(0) || initialValidators.length == 0 || initialQuorum == 0 || initialQuorum > initialValidators.length) {
            revert InvalidConfiguration();
        }
        admin = initialAdmin;
        for (uint256 i; i < initialValidators.length; ++i) {
            address validator = initialValidators[i];
            if (validator == address(0) || validators[validator]) revert InvalidConfiguration();
            validators[validator] = true;
            ++validatorCount;
            emit ValidatorUpdated(validator, true);
        }
        quorum = initialQuorum;
        emit QuorumUpdated(initialQuorum);
    }

    function setValidator(address validator, bool enabled) external onlyAdmin {
        if (validator == address(0)) revert InvalidConfiguration();
        if (validators[validator] == enabled) return;
        validators[validator] = enabled;
        if (enabled) ++validatorCount;
        else --validatorCount;
        if (quorum == 0 || quorum > validatorCount) revert InvalidConfiguration();
        emit ValidatorUpdated(validator, enabled);
    }

    function setQuorum(uint256 newQuorum) external onlyAdmin {
        if (newQuorum == 0 || newQuorum > validatorCount) revert InvalidConfiguration();
        quorum = newQuorum;
        emit QuorumUpdated(newQuorum);
    }

    function setRemoteBridge(uint256 chainId, address bridge) external onlyAdmin {
        if (chainId == 0 || chainId == block.chainid || bridge == address(0)) revert InvalidConfiguration();
        remoteBridge[chainId] = bridge;
        emit RemoteBridgeUpdated(chainId, bridge);
    }

    function setAsset(uint256 remoteChainId, address remoteToken, address localToken, bool enabled) external onlyAdmin {
        if (remoteChainId == 0 || remoteToken == address(0) || localToken == address(0)) revert InvalidConfiguration();
        if (enabled && remoteBridge[remoteChainId] == address(0)) revert InvalidConfiguration();
        localTokenForRemoteToken[remoteChainId][remoteToken] = localToken;
        assetEnabled[remoteChainId][remoteToken] = enabled;
        emit AssetUpdated(remoteChainId, remoteToken, localToken, enabled);
    }

    function setPaused(bool value) external onlyAdmin {
        paused = value;
        emit PauseUpdated(value);
    }

    function transferAdmin(address nextAdmin) external onlyAdmin {
        if (nextAdmin == address(0)) revert InvalidConfiguration();
        pendingAdmin = nextAdmin;
        emit AdminTransferStarted(nextAdmin);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert Unauthorized();
        address previous = admin;
        admin = msg.sender;
        pendingAdmin = address(0);
        emit AdminTransferred(previous, msg.sender);
    }

    function lock(address localToken, uint256 amount, uint256 destinationChainId, address remoteToken, address recipient)
        external whenNotPaused returns (bytes32 transferId)
    {
        if (amount == 0 || recipient == address(0) || remoteToken == address(0)) revert InvalidTransfer();
        if (remoteBridge[destinationChainId] == address(0)) revert UnsupportedAsset();
        // The destination token is allowlisted and paired with this local escrow token.
        if (
            !assetEnabled[destinationChainId][remoteToken]
                || localTokenForRemoteToken[destinationChainId][remoteToken] != localToken
        ) revert UnsupportedAsset();

        uint256 beforeBalance = IKuboBridgeERC20(localToken).balanceOf(address(this));
        _safeTransferFrom(localToken, msg.sender, address(this), amount);
        uint256 received = IKuboBridgeERC20(localToken).balanceOf(address(this)) - beforeBalance;
        if (received != amount) revert FeeOnTransferUnsupported();

        uint256 nonce = ++nextNonce;
        if (block.chainid > type(uint64).max || destinationChainId > type(uint64).max) revert InvalidConfiguration();
        transferId = _transferDigest(
            block.chainid, address(this), destinationChainId, remoteBridge[destinationChainId],
            localToken, remoteToken, recipient, amount, nonce
        );
        lockedTotals[localToken] += amount;
        emit Locked(transferId, destinationChainId, msg.sender, localToken, remoteToken, recipient, amount, nonce);
    }

    /// @notice Releases locally escrowed tokens after a quorum attests to a finalized remote lock.
    /// @param signatures EIP-191 signatures sorted by recovered signer address, ascending.
    function release(
        uint256 sourceChainId,
        address sourceToken,
        address localToken,
        address recipient,
        uint256 amount,
        uint256 nonce,
        bytes[] calldata signatures
    ) external whenNotPaused returns (bytes32 transferId) {
        if (amount == 0 || recipient == address(0) || nonce == 0) revert InvalidTransfer();
        if (remoteBridge[sourceChainId] == address(0)) revert UnsupportedAsset();
        if (!assetEnabled[sourceChainId][sourceToken] || localTokenForRemoteToken[sourceChainId][sourceToken] != localToken) {
            revert UnsupportedAsset();
        }

        transferId = keccak256(abi.encode(
            sourceChainId, remoteBridge[sourceChainId], block.chainid, address(this),
            sourceToken, localToken, recipient, amount, nonce
        ));
        if (consumedTransfers[transferId]) revert Replay();

        bytes32 digest = keccak256(abi.encode(
            address(this), block.chainid, sourceChainId, remoteBridge[sourceChainId],
            sourceToken, localToken, recipient, amount, nonce
        ));
        bytes32 signedDigest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        _verifyQuorum(signedDigest, signatures);

        consumedTransfers[transferId] = true;
        releasedTotals[localToken] += amount;
        _safeTransfer(localToken, recipient, amount);
        emit Released(transferId, sourceChainId, recipient, localToken, sourceToken, amount, nonce);
    }

    function _transferDigest(
        uint256 sourceChainId,
        address sourceBridge,
        uint256 destinationChainId,
        address destinationBridge,
        address sourceToken,
        address destinationToken,
        address recipient,
        uint256 amount,
        uint256 nonce
    ) private pure returns (bytes32) {
        if (
            sourceChainId > type(uint64).max || destinationChainId > type(uint64).max
                || nonce > type(uint64).max
        ) revert InvalidTransfer();
        return sha256(abi.encodePacked(
            bytes("KUBOFUN_NATIVE_BRIDGE_V1"),
            uint64(sourceChainId),
            bytes32(uint256(uint160(sourceBridge))),
            uint64(destinationChainId),
            bytes32(uint256(uint160(destinationBridge))),
            bytes32(uint256(uint160(sourceToken))),
            bytes32(uint256(uint160(destinationToken))),
            bytes32(uint256(uint160(recipient))),
            amount,
            uint64(nonce)
        ));
    }

    function _verifyQuorum(bytes32 digest, bytes[] calldata signatures) private view {
        if (signatures.length < quorum || signatures.length > validatorCount) revert InvalidSignatures();
        address previous;
        for (uint256 i; i < signatures.length; ++i) {
            bytes calldata sig = signatures[i];
            if (sig.length != 65) revert InvalidSignatures();
            bytes32 r;
            bytes32 s;
            uint8 v;
            assembly {
                r := calldataload(sig.offset)
                s := calldataload(add(sig.offset, 32))
                v := byte(0, calldataload(add(sig.offset, 64)))
            }
            if (uint256(s) > SECP256K1_HALF_N || (v != 27 && v != 28)) revert InvalidSignatures();
            address signer = ecrecover(digest, v, r, s);
            if (signer == address(0) || !validators[signer] || signer <= previous) revert InvalidSignatures();
            previous = signer;
        }
    }

    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IKuboBridgeERC20.transfer.selector, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IKuboBridgeERC20.transferFrom.selector, from, to, amount));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) revert TransferFailed();
    }
}
