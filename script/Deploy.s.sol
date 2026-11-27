// SPDX-License-Identifier: Apache-2.0
// SPDX-FileCopyrightText: 2026 TaskSentry contributors
pragma solidity ^0.8.24;

import {Script} from "forge-std/Script.sol";
import {TaskLedger} from "../contracts/TaskLedger.sol";

/// Deploy TaskLedger to the QoreChain diana testnet.
///   forge script script/Deploy.s.sol --rpc-url qorechain_testnet --broadcast
/// The deployer needs a live EVM window (see README "Try it on chain").
contract Deploy is Script {
    function run() external returns (TaskLedger ledger) {
        vm.startBroadcast();
        ledger = new TaskLedger();
        vm.stopBroadcast();
    }
}
