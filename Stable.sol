// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice Single-merchant testnet gateway. Amounts are in token base units.
contract Stable is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Invoice {
        address token;
        uint256 amount;
        bool paid;
    }

    address public immutable merchant;
    address public immutable usdt;
    address public immutable usdc;
    mapping(bytes32 => Invoice) public invoices;

    error UnsupportedChain();
    error InvalidConfiguration();
    error Unauthorized();
    error InvalidInvoice();
    error AlreadyRegistered();
    error AlreadyPaid();
    error IncorrectSettlement();

    event Registered(bytes32 indexed id, address indexed token, uint256 amount);
    event Paid(bytes32 indexed id, address indexed token, address indexed payer, address merchant, uint256 amount);

    modifier testnet() {
        if (block.chainid != 31337 && block.chainid != 11155111) revert UnsupportedChain();
        _;
    }

    constructor(address merchant_, address usdt_, address usdc_) testnet {
        if (merchant_ == address(0) || merchant_ == usdt_ || merchant_ == usdc_ ||
            usdt_ == usdc_ || usdt_.code.length == 0 || usdc_.code.length == 0) {
            revert InvalidConfiguration();
        }
        merchant = merchant_;
        usdt = usdt_;
        usdc = usdc_;
    }

    function register(bytes32 id, address token, uint256 amount) external testnet nonReentrant {
        if (msg.sender != merchant) revert Unauthorized();
        if (id == bytes32(0) || amount == 0 || (token != usdt && token != usdc)) revert InvalidInvoice();
        if (invoices[id].token != address(0)) revert AlreadyRegistered();

        invoices[id] = Invoice(token, amount, false);
        emit Registered(id, token, amount);
    }

    /// @dev No custody. The payer approves this contract before calling pay.
    function pay(bytes32 id, address token, uint256 amount) external testnet nonReentrant {
        Invoice storage invoice = invoices[id];
        if (invoice.token == address(0) || invoice.token != token || invoice.amount != amount) {
            revert InvalidInvoice();
        }
        if (invoice.paid) revert AlreadyPaid();

        invoice.paid = true;
        IERC20 asset = IERC20(token);
        uint256 beforePayment = asset.balanceOf(merchant);
        asset.safeTransferFrom(msg.sender, merchant, amount);
        if (asset.balanceOf(merchant) != beforePayment + amount) revert IncorrectSettlement();
        emit Paid(id, token, msg.sender, merchant, amount);
    }
}

/// @notice Anvil-only mock with a fixed supply and no public mint function.
contract MockStable is ERC20 {
    constructor(string memory ticker, address payer) ERC20(string.concat("Mock ", ticker), ticker) {
        require(block.chainid == 31337, "Anvil only");
        _mint(payer, 1_000_000 * 10 ** 6);
    }

    function decimals() public pure override returns (uint8) {
        return 6;
    }
}
