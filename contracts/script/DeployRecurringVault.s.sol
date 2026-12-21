// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {RecurringVault} from "../src/RecurringVault.sol";

contract DeployRecurringVault is Script {
    // Verified QMS Testnet 2 (Chain ID 19480) addresses
    address internal constant QWAP_ROUTER = 0x59Ca63b6C1e0B42377edB27d93AA9c1a211f1cb1;
    address internal constant WQMS = 0x9AA510295aC664A3d5A3182a3eFe959DE2B12c34;
    address internal constant USDC = 0xDd4D61DF875cc613E1372c78827a5F4C2741bf11;
    address internal constant USDT = 0x5D1386fC130143F92511bC2D18124D3E414ed429;
    address internal constant WETH = 0x43D7c8434A5290a32C8725224870ad6f85132a31;
    address internal constant WBTC = 0x5eBfE302200a5b22E182a5C0D10444Fe44b2A678;

    function run() external returns (RecurringVault vault) {
        address initialOwner = vm.envOr("VAULT_OWNER", msg.sender);
        address router = vm.envOr("QWAP_ROUTER", QWAP_ROUTER);
        address initialKeeper = vm.envOr("INITIAL_KEEPER", address(0));

        address[] memory allowlist = new address[](5);
        allowlist[0] = WQMS;
        allowlist[1] = USDC;
        allowlist[2] = USDT;
        allowlist[3] = WETH;
        allowlist[4] = WBTC;

        vm.startBroadcast();
        vault = new RecurringVault(initialOwner, router, allowlist);
        if (initialKeeper != address(0) && initialOwner == msg.sender) {
            vault.setKeeperAuthorization(initialKeeper, true);
        }
        vm.stopBroadcast();

        console2.log("RecurringVault deployed at:", address(vault));
        console2.log("Owner:", initialOwner);
        console2.log("QwapRouter:", router);
        console2.log("WQMS:", vault.wqms());
        if (initialKeeper != address(0)) {
            console2.log("Initial authorized keeper:", initialKeeper);
            if (initialOwner != msg.sender) {
                console2.log("NOTE: VAULT_OWNER != deployer; call setKeeperAuthorization from VAULT_OWNER.");
            }
        }
    }
}
