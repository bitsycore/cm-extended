// CM-Extended - minimal ZIP writer (no compression: JPEGs are already compressed).
// cmxZip([{ name: 'a.jpg', data: Uint8Array }, ...]) returns a Blob.
const cmxZip = (() => {
	const kCrcTable = new Uint32Array(256);
	for (let vN = 0; vN < 256; vN++) {
		let vC = vN;
		for (let vK = 0; vK < 8; vK++) vC = vC & 1 ? 0xEDB88320 ^ (vC >>> 1) : vC >>> 1;
		kCrcTable[vN] = vC;
	}

	// CRC-32 of a byte array.
	function crc32(inBytes) {
		let vCrc = 0xFFFFFFFF;
		for (let vI = 0; vI < inBytes.length; vI++) vCrc = kCrcTable[(vCrc ^ inBytes[vI]) & 0xFF] ^ (vCrc >>> 8);
		return (vCrc ^ 0xFFFFFFFF) >>> 0;
	}

	// Build a little-endian header from [size, value] pairs.
	function header(inFields) {
		const vView = new DataView(new ArrayBuffer(inFields.reduce((inSum, inField) => inSum + inField[0], 0)));
		let vPos = 0;
		for (const [vSize, vValue] of inFields) {
			if (vSize === 2) vView.setUint16(vPos, vValue, true); else vView.setUint32(vPos, vValue, true);
			vPos += vSize;
		}
		return new Uint8Array(vView.buffer);
	}

	return (inFiles) => {
		const vEncoder = new TextEncoder();
		const vParts = [];   // local headers + file data
		const vCentral = []; // central directory entries
		let vOffset = 0;
		for (const vFile of inFiles) {
			const vName = vEncoder.encode(vFile.name);
			const vCrc = crc32(vFile.data);
			const vSize = vFile.data.length;
			// version 2.0, flag 0x800 = UTF-8 names, method 0 = stored, fixed date 1980-01-01
			const vCommon = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, vCrc], [4, vSize], [4, vSize], [2, vName.length], [2, 0]];
			const vLocal = header([[4, 0x04034B50], ...vCommon]);
			vParts.push(vLocal, vName, vFile.data);
			vCentral.push(header([[4, 0x02014B50], [2, 20], ...vCommon, [2, 0], [2, 0], [2, 0], [4, 0], [4, vOffset]]), vName);
			vOffset += vLocal.length + vName.length + vSize;
		}
		const vCentralSize = vCentral.reduce((inSum, inPart) => inSum + inPart.length, 0);
		const vEnd = header([[4, 0x06054B50], [2, 0], [2, 0], [2, inFiles.length], [2, inFiles.length], [4, vCentralSize], [4, vOffset], [2, 0]]);
		return new Blob([...vParts, ...vCentral, vEnd], { type: 'application/zip' });
	};
})();
if (typeof module !== 'undefined') module.exports = cmxZip;
