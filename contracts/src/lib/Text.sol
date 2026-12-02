// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

/// @title Text
/// @notice The few string helpers the signed messages need: decimal numbers, fixed-point amounts, lowercase hex.
library Text {
    bytes16 private constant HEX = "0123456789abcdef";

    /// Decimal digits of `v`, no separators.
    function dec(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 x = v; x != 0; x /= 10) {
            len++;
        }
        bytes memory out = new bytes(len);
        for (uint256 i = len; v != 0; v /= 10) {
            // forge-lint: disable-next-line(unsafe-typecast) a single digit fits in a byte
            out[--i] = bytes1(uint8(48 + v % 10));
        }
        return string(out);
    }

    /// `v` with `decimals` fractional digits, always written in full: amount(2500000, 6) = "2.500000".
    function amount(uint256 v, uint8 decimals) internal pure returns (string memory) {
        uint256 unit = 10 ** decimals;
        string memory frac = dec(v % unit);
        bytes memory pad = new bytes(decimals - bytes(frac).length);
        for (uint256 i; i < pad.length; i++) {
            pad[i] = "0";
        }
        return string.concat(dec(v / unit), ".", string(pad), frac);
    }

    /// `0x` and 40 lowercase hex digits.
    function addr(address a) internal pure returns (string memory) {
        return hex20(bytes20(a));
    }

    function hex20(bytes20 b) internal pure returns (string memory) {
        bytes memory out = new bytes(42);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < 20; i++) {
            out[2 + 2 * i] = HEX[uint8(b[i]) >> 4];
            out[3 + 2 * i] = HEX[uint8(b[i]) & 0x0f];
        }
        return string(out);
    }

    /// `0x` and 64 lowercase hex digits.
    function hex32(bytes32 b) internal pure returns (string memory) {
        bytes memory out = new bytes(66);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i; i < 32; i++) {
            out[2 + 2 * i] = HEX[uint8(b[i]) >> 4];
            out[3 + 2 * i] = HEX[uint8(b[i]) & 0x0f];
        }
        return string(out);
    }

    /// True when `s` is 1 to `maxLen` bytes, each a letter, digit, space or one of `.,-'/#&`.
    function isPlainName(string memory s, uint256 maxLen) internal pure returns (bool) {
        bytes memory b = bytes(s);
        if (b.length == 0 || b.length > maxLen) return false;
        for (uint256 i; i < b.length; i++) {
            bytes1 c = b[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c == " " || c == "."
                || c == "," || c == "-" || c == "'" || c == "/" || c == "#" || c == "&";
            if (!ok) return false;
        }
        return true;
    }
}
