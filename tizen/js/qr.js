/* Self-contained pure-JS QR Code SVG generator (Byte mode, ECC Level L, Versions 1..6)
 * Zero network calls, works offline on Samsung Tizen TVs.
 */
(function (root) {
  'use strict';
  var CS = root.CS = root.CS || {};

  /* GF(256) exp/log tables with primitive poly 0x11D */
  var EXP = new Array(512);
  var LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11D;
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(deg) {
    var p = [1];
    for (var i = 0; i < deg; i++) {
      var next = new Array(p.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      for (var j = 0; j < p.length; j++) {
        next[j] ^= p[j];
        next[j + 1] ^= gfMul(p[j], EXP[i]);
      }
      p = next;
    }
    return p;
  }

  function rsRemainder(data, ecLen) {
    var gen = rsGenerator(ecLen);
    var res = data.slice();
    for (var i = 0; i < ecLen; i++) res.push(0);
    for (var j = 0; j < data.length; j++) {
      var factor = res[j];
      if (factor === 0) continue;
      for (var k = 0; k < gen.length; k++) {
        res[j + k] ^= gfMul(gen[k], factor);
      }
    }
    return res.slice(data.length);
  }

  /* Version table (ECC Level L): [version, dataCodewords, ecCodewordsPerBlock, numBlocks, alignPositions] */
  var VERSIONS = [
    null,
    { v: 1, data: 19, ec: 7, blocks: 1, align: [] },
    { v: 2, data: 34, ec: 10, blocks: 1, align: [6, 18] },
    { v: 3, data: 55, ec: 15, blocks: 1, align: [6, 22] },
    { v: 4, data: 80, ec: 20, blocks: 1, align: [6, 26] },
    { v: 5, data: 108, ec: 26, blocks: 1, align: [6, 30] },
    { v: 6, data: 136, ec: 18, blocks: 2, align: [6, 34] }
  ];

  function utf8Bytes(str) {
    var out = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) { out.push(0xC0 | (c >> 6), 0x80 | (c & 0x3F)); }
      else { out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 0x3F), 0x80 | (c & 0x3F)); }
    }
    return out;
  }

  function pickVersion(byteLen) {
    var needBits = 4 + 8 + byteLen * 8;
    for (var v = 1; v < VERSIONS.length; v++) {
      if (VERSIONS[v].data * 8 >= needBits) return VERSIONS[v];
    }
    return null;
  }

  function buildCodewords(bytes, spec) {
    var bits = [];
    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    }
    pushBits(4, 4); /* Byte mode */
    pushBits(bytes.length, 8); /* Char count (v1-v9) */
    for (var i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
    var totalBits = spec.data * 8;
    var term = Math.min(4, totalBits - bits.length);
    pushBits(0, term);
    while (bits.length % 8 !== 0) bits.push(0);
    var data = [];
    for (var j = 0; j < bits.length; j += 8) {
      var b = 0;
      for (var k = 0; k < 8; k++) b = (b << 1) | bits[j + k];
      data.push(b);
    }
    var pad = [0xEC, 0x11];
    var pi = 0;
    while (data.length < spec.data) {
      data.push(pad[pi % 2]);
      pi++;
    }
    /* Split into blocks, compute RS, interleave */
    var blockLen = Math.floor(spec.data / spec.blocks);
    var dBlocks = [];
    var eBlocks = [];
    for (var bi = 0; bi < spec.blocks; bi++) {
      var blk = data.slice(bi * blockLen, (bi + 1) * blockLen);
      dBlocks.push(blk);
      eBlocks.push(rsRemainder(blk, spec.ec));
    }
    var out = [];
    for (var di = 0; di < blockLen; di++) {
      for (var b1 = 0; b1 < spec.blocks; b1++) out.push(dBlocks[b1][di]);
    }
    for (var ei = 0; ei < spec.ec; ei++) {
      for (var b2 = 0; b2 < spec.blocks; b2++) out.push(eBlocks[b2][ei]);
    }
    return out;
  }

  function makeFormatBits(mask) {
    /* Level L = 01 */
    var data = (1 << 3) | mask;
    var d = data << 10;
    var gen = 0x537;
    for (var i = 14; i >= 10; i--) {
      if ((d >> i) & 1) d ^= gen << (i - 10);
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function encodeMatrix(text) {
    var bytes = utf8Bytes(String(text || ''));
    var spec = pickVersion(bytes.length);
    if (!spec) return null;
    var size = 17 + spec.v * 4;
    var grid = [];
    var fixed = [];
    for (var r = 0; r < size; r++) {
      grid.push(new Array(size));
      fixed.push(new Array(size));
      for (var c = 0; c < size; c++) { grid[r][c] = 0; fixed[r][c] = false; }
    }

    function setMod(y, x, val, isFix) {
      if (y < 0 || x < 0 || y >= size || x >= size) return;
      grid[y][x] = val ? 1 : 0;
      if (isFix) fixed[y][x] = true;
    }

    function drawFinder(cy, cx) {
      for (var dy = -4; dy <= 4; dy++) {
        for (var dx = -4; dx <= 4; dx++) {
          var y = cy + dy, x = cx + dx;
          if (y < 0 || x < 0 || y >= size || x >= size) continue;
          var dist = Math.max(Math.abs(dy), Math.abs(dx));
          var dark = dist <= 1 || dist === 3;
          setMod(y, x, dark && dist <= 3, true);
        }
      }
    }

    drawFinder(3, 3);
    drawFinder(3, size - 4);
    drawFinder(size - 4, 3);

    /* Timing patterns */
    for (var t = 8; t < size - 8; t++) {
      setMod(6, t, t % 2 === 0, true);
      setMod(t, 6, t % 2 === 0, true);
    }

    /* Alignment patterns */
    var ap = spec.align;
    for (var ai = 0; ai < ap.length; ai++) {
      for (var aj = 0; aj < ap.length; aj++) {
        var ay = ap[ai], ax = ap[aj];
        if ((ay === 6 && ax === 6) || (ay === 6 && ax === size - 7) || (ay === size - 7 && ax === 6)) continue;
        for (var dy = -2; dy <= 2; dy++) {
          for (var dx = -2; dx <= 2; dx++) {
            var d = Math.max(Math.abs(dy), Math.abs(dx));
            setMod(ay + dy, ax + dx, d !== 1, true);
          }
        }
      }
    }

    /* Dark module */
    setMod(size - 8, 8, 1, true);

    /* Reserve format info areas */
    for (var f = 0; f < 9; f++) {
      if (!fixed[8][f]) fixed[8][f] = true;
      if (!fixed[f][8]) fixed[f][8] = true;
    }
    for (var f2 = 0; f2 < 8; f2++) {
      fixed[8][size - 1 - f2] = true;
      fixed[size - 1 - f2][8] = true;
    }

    /* Place data codewords in zig-zag */
    var codewords = buildCodewords(bytes, spec);
    var bitIdx = 0;
    var totalDataBits = codewords.length * 8;
    var up = true;
    for (var col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (var step = 0; step < size; step++) {
        var row = up ? (size - 1 - step) : step;
        for (var side = 0; side < 2; side++) {
          var x = col - side;
          if (fixed[row][x]) continue;
          var bit = 0;
          if (bitIdx < totalDataBits) {
            bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          grid[row][x] = bit;
        }
      }
      up = !up;
    }

    /* Evaluate masks 0..7 and pick lowest penalty */
    var bestMask = 0;
    var bestScore = Infinity;
    function applyMaskBit(mask, r, c) {
      switch (mask) {
        case 0: return (r + c) % 2 === 0;
        case 1: return r % 2 === 0;
        case 2: return c % 3 === 0;
        case 3: return (r + c) % 3 === 0;
        case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
        case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
        case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
        default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      }
    }

    for (var m = 0; m < 8; m++) {
      var test = grid.map(function (rowArr, r) {
        return rowArr.map(function (val, c) {
          return (!fixed[r][c] && applyMaskBit(m, r, c)) ? (val ^ 1) : val;
        });
      });
      var score = 0;
      for (var rr = 0; rr < size; rr++) {
        var run = 1;
        for (var cc = 1; cc < size; cc++) {
          if (test[rr][cc] === test[rr][cc - 1]) run++;
          else { if (run >= 5) score += 3 + (run - 5); run = 1; }
        }
        if (run >= 5) score += 3 + (run - 5);
      }
      for (var cc2 = 0; cc2 < size; cc2++) {
        var run2 = 1;
        for (var rr2 = 1; rr2 < size; rr2++) {
          if (test[rr2][cc2] === test[rr2 - 1][cc2]) run2++;
          else { if (run2 >= 5) score += 3 + (run2 - 5); run2 = 1; }
        }
        if (run2 >= 5) score += 3 + (run2 - 5);
      }
      if (score < bestScore) { bestScore = score; bestMask = m; }
    }

    /* Apply best mask */
    for (var ry = 0; ry < size; ry++) {
      for (var rx = 0; rx < size; rx++) {
        if (!fixed[ry][rx] && applyMaskBit(bestMask, ry, rx)) grid[ry][rx] ^= 1;
      }
    }

    /* Write format information (ISO/IEC 18004: bit 14 MSB -> bit 0 LSB) */
    var fmt = makeFormatBits(bestMask);
    for (var i = 0; i < 6; i++) setMod(8, i, (fmt >> (14 - i)) & 1, true);
    setMod(8, 7, (fmt >> 8) & 1, true);
    setMod(8, 8, (fmt >> 7) & 1, true);
    setMod(7, 8, (fmt >> 6) & 1, true);
    for (var i2 = 0; i2 < 6; i2++) setMod(5 - i2, 8, (fmt >> (5 - i2)) & 1, true);
    /* Copy 2: bits 14..8 down bottom-left, bits 7..0 across top-right (preserves dark module at size-8, 8) */
    for (var j = 0; j < 7; j++) setMod(size - 1 - j, 8, (fmt >> (14 - j)) & 1, true);
    for (var j2 = 0; j2 < 8; j2++) setMod(8, size - 8 + j2, (fmt >> (7 - j2)) & 1, true);

    return { size: size, modules: grid, version: spec.v };
  }

  function toSvg(text, quiet) {
    var qr = encodeMatrix(text);
    if (!qr) return '';
    var q = quiet == null ? 3 : quiet;
    var dim = qr.size + q * 2;
    var path = [];
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) {
          path.push('M' + (x + q) + ',' + (y + q) + 'h1v1h-1z');
        }
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" shape-rendering="crispEdges">' +
      '<rect width="' + dim + '" height="' + dim + '" fill="#ffffff"/>' +
      '<path d="' + path.join('') + '" fill="#080a18"/></svg>';
  }

  CS.qr = {
    encodeMatrix: encodeMatrix,
    toSvg: toSvg
  };
})(typeof window !== 'undefined' ? window : globalThis);
