// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

import {IMentari} from "../../src/ImbangVault.sol";

/// Records retirements the way Mentari numbers them (from 1), without the bridge.
contract MockMentari {
    IMentari.Retirement[] internal _r;

    function retireAs(address holder, uint64 wh) external returns (uint256 n) {
        _r.push(IMentari.Retirement(holder, wh, uint64(_r.length + 1), uint64(block.timestamp)));
        return _r.length;
    }

    function retirement(uint256 n) external view returns (IMentari.Retirement memory) {
        require(n != 0 && n <= _r.length, "UnknownRetirement");
        return _r[n - 1];
    }
}
