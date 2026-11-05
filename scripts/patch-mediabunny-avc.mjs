// Local correction for Mediabunny 1.65.1 (MPL-2.0). H.264 stores the height in
// map units; interlaced pictures have two macroblock rows per map unit.
// Keep the patch reproducible without modifying the installed dependency.
export function patchAvcHeight(source) {
  const pattern =
    /const codedHeight = 16 \* \(picHeightInMapUnitsMinus1 \+ 1\);\s*let displayWidth = codedWidth;\s*let displayHeight = codedHeight;\s*const frameMbsOnlyFlag = bitstream\.readBits\(1\);/g;
  if ([...source.matchAll(pattern)].length !== 1)
    throw new Error('Review the Mediabunny AVC height patch: the upstream parser has changed.');
  return source.replace(
    pattern,
    `const frameMbsOnlyFlag = bitstream.readBits(1);
        const codedHeight = 16 * (2 - frameMbsOnlyFlag) * (picHeightInMapUnitsMinus1 + 1);
        let displayWidth = codedWidth;
        let displayHeight = codedHeight;`,
  );
}
