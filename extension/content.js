// CM-Extended - content script.
// The list view keeps the card image URL inside the hover tooltip of the camera icon
// (data-bs-title='<img src="...">'). We read that URL and show the image in the row.
(() => {
	const kDefaults = { showImages: true, imageHeight: 64, showDownload: true };
	const kImageHost = 'product-images.s3.cardmarket.com';
	const kSelector = '.thumbnail-icon:not([data-cmx])';
	let vSettings = kDefaults;

	// Extract the image URL from the tooltip markup of a camera icon.
	function getImageUrl(inIcon) {
		const vHtml = inIcon.getAttribute('data-bs-title')
			|| inIcon.getAttribute('data-bs-original-title')
			|| inIcon.getAttribute('title')
			|| '';
		const vMatch = /src\s*=\s*["']([^"']+)["']/.exec(vHtml);
		if (!vMatch) return null;
		try {
			const vUrl = new URL(vMatch[1], location.href);
			return vUrl.protocol === 'https:' ? vUrl.href : null;
		} catch (e) {
			return null;
		}
	}

	// Add a thumbnail to every camera icon not handled yet.
	function addThumbnails() {
		if (!vSettings.showImages) return;
		for (const vIcon of document.querySelectorAll(kSelector)) {
			vIcon.setAttribute('data-cmx', '1');
			const vUrl = getImageUrl(vIcon);
			if (!vUrl) continue;
			const vImg = document.createElement('img');
			vImg.className = 'cmx-thumb';
			vImg.loading = 'lazy';
			vImg.decoding = 'async';
			vImg.alt = '';
			vImg.src = vUrl;
			vIcon.appendChild(vImg);
		}
	}

	// Apply the current settings to the page.
	function apply() {
		const vRoot = document.documentElement;
		vRoot.classList.toggle('cmx-img', !!vSettings.showImages);
		vRoot.style.setProperty('--cmx-h', vSettings.imageHeight + 'px');
		addThumbnails();
		addDownloadButton();
	}

	// List the card images of a page (the current one by default): [{ name, url }], one per row.
	function listImages(inRoot = document, inSeen = new Set()) {
		const vList = [];
		const vSeen = inSeen;
		for (const vIcon of inRoot.querySelectorAll('.table-body .thumbnail-icon')) {
			const vUrl = getImageUrl(vIcon);
			if (!vUrl || vSeen.has(vUrl) || new URL(vUrl).hostname !== kImageHost) continue;
			vSeen.add(vUrl);
			const vRow = vIcon.closest('.row');
			const vNameNode = vRow && vRow.querySelector('[data-testid="name"]');
			const vNumberNode = vRow && vRow.querySelector('[data-testid="collector_number"]');
			const vId = vUrl.split('/').pop().replace(/\.\w+$/, '');
			const vExt = (/\.(\w{3,4})$/.exec(new URL(vUrl).pathname) || [0, 'jpg'])[1];
			let vName = cleanName((vNameNode ? vNameNode.textContent : '') || vId);
			const vNumber = vNumberNode ? vNumberNode.textContent.trim() : '';
			if (vNumber) vName = vNumber.padStart(3, '0') + ' - ' + vName;
			vList.push({ name: vName + ' [' + vId + '].' + vExt, url: vUrl });
		}
		return vList;
	}

	// Make a text usable as a file name.
	function cleanName(inText) {
		return inText.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
	}

	// Firefox: content.fetch runs the request exactly as the page itself would (same origin and referer).
	// Chrome: the content script fetch already behaves that way.
	const vFetch = (typeof content !== 'undefined' && content.fetch) ? content.fetch.bind(content) : fetch;

	// Number of pages of the list, read from the "Page 2 of 3" text of the pagination (1 when there is none).
	function getPageCount() {
		const vNode = document.querySelector('#pagination .mx-1') || document.getElementById('pagination');
		const vNumbers = vNode ? vNode.textContent.match(/\d+/g) : null;
		return vNumbers && vNumbers.length >= 2 ? Number(vNumbers[vNumbers.length - 1]) : 1;
	}

	// List the card images of every page of the list. The other pages are loaded one at a time,
	// with a pause in between, exactly as if they were opened by hand. Returns { images, note }.
	async function listAllImages(inButton) {
		const vSeen = new Set();
		const vImages = listImages(document, vSeen);
		const vCurrent = Number(new URL(location.href).searchParams.get('site')) || 1;
		const vCount = Math.min(getPageCount(), kMaxPages);
		let vNote = getPageCount() > kMaxPages ? 'Limited to the first ' + kMaxPages + ' pages. ' : '';
		for (let vPage = 1; vPage <= vCount; vPage++) {
			if (vPage === vCurrent) continue;
			inButton.textContent = 'Reading page ' + vPage + '/' + vCount + '\u2026';
			await new Promise((inDone) => setTimeout(inDone, kPageDelayMs));
			const vUrl = new URL(location.href);
			vUrl.searchParams.set('site', vPage);
			try {
				const vResponse = await vFetch(vUrl.href, { credentials: 'include' });
				if (!vResponse.ok) throw new Error('HTTP ' + vResponse.status);
				const vDoc = new DOMParser().parseFromString(await vResponse.text(), 'text/html');
				const vFound = listImages(vDoc, vSeen);
				if (!vFound.length) throw new Error('no card found');
				vImages.push(...vFound);
			} catch (e) {
				// The site refused or changed: stop asking for pages and keep what we have.
				console.warn('[CM-Extended] page failed:', vUrl.href, e);
				vNote += 'Stopped at page ' + vPage + ' (' + String(e && e.message || e) + '). ';
				break;
			}
		}
		return { images: vImages, note: vNote };
	}

	// Download the images (of the current page, or of all pages), one after the other, and save them as a single ZIP.
	async function downloadZip(inButton, inAllPages) {
		const vLabel = inButton.dataset.label;
		const vFiles = [];
		let vFailed = 0;
		let vReason = ''; // first error met, shown as tooltip on the button
		for (const vOther of inButton.parentNode.querySelectorAll('button')) vOther.disabled = true;
		const vListing = inAllPages ? await listAllImages(inButton) : { images: listImages(), note: '' };
		const vImages = vListing.images;
		for (let vI = 0; vI < vImages.length; vI++) {
			inButton.textContent = 'Downloading ' + (vI + 1) + '/' + vImages.length + '\u2026';
			if (vI) await new Promise((inDone) => setTimeout(inDone, kImageDelayMs));
			try {
				// cache: 'reload' -> do not reuse the copy cached for the <img>, it has no CORS header
				const vResponse = await vFetch(vImages[vI].url, { mode: 'cors', credentials: 'omit', cache: 'reload' });
				if (!vResponse.ok) throw new Error('HTTP ' + vResponse.status);
				vFiles.push({ name: vImages[vI].name, data: new Uint8Array(await vResponse.arrayBuffer()) });
			} catch (e) {
				vFailed++;
				if (!vReason) vReason = String(e && e.message || e);
				console.warn('[CM-Extended] image failed:', vImages[vI].url, e);
				// First image blocked by the browser: the extension lacks access to the image server.
				// Stop here and open the extension page that asks for it (only an extension page may ask).
				if (!vFiles.length && /NetworkError|Failed to fetch/i.test(vReason)) {
					window.open(chrome.runtime.getURL('popup.html?grant'), 'cmxGrant', 'popup,width=340,height=260');
					for (const vOther of inButton.parentNode.querySelectorAll('button')) vOther.disabled = false;
					inButton.textContent = vLabel;
					inButton.title = 'Image access is needed: allow it in the window that opened, then click again.';
					return;
				}
			}
		}
		if (vFiles.length) {
			const vLink = document.createElement('a');
			vLink.href = URL.createObjectURL(cmxZip(vFiles));
			vLink.download = cleanName(document.title.split('|')[0] || 'cardmarket') + (inAllPages ? ' (all pages)' : '') + '.zip';
			document.body.appendChild(vLink);
			vLink.click();
			vLink.remove();
			setTimeout(() => URL.revokeObjectURL(vLink.href), 60000);
		}
		for (const vOther of inButton.parentNode.querySelectorAll('button')) vOther.disabled = false;
		const vProblem = vFailed || vListing.note;
		inButton.textContent = vProblem ? vLabel + ' (' + vFiles.length + '/' + vImages.length + ' images' + (vListing.note ? ', incomplete' : '') + ')' : vLabel;
		inButton.title = vListing.note + (vFailed ? 'First image error: ' + vReason : '');
	}

	const kButtonLabel = 'Download images (.zip)';
	const kMaxPages = 20;      // safety limit for the "all pages" download
	const kPageDelayMs = 2000; // pause between two page loads
	const kImageDelayMs = 250; // pause between two image downloads

	// Create one download button.
	function makeButton(inLabel, inAllPages) {
		const vButton = document.createElement('button');
		vButton.type = 'button';
		vButton.className = 'btn btn-sm btn-primary ms-1';
		vButton.textContent = inLabel;
		vButton.dataset.label = inLabel;
		vButton.addEventListener('click', () => downloadZip(vButton, inAllPages));
		return vButton;
	}

	// Add (or show / hide) the download button above the list.
	function addDownloadButton() {
		let vBox = document.getElementById('cmx-download');
		if (!vBox && vSettings.showDownload) {
			const vIcon = document.querySelector('.table-body .thumbnail-icon');
			const vTable = vIcon && vIcon.closest('.table');
			if (!vTable) return;
			vBox = document.createElement('div');
			vBox.id = 'cmx-download';
			vBox.appendChild(makeButton(kButtonLabel, false));
			const vPages = getPageCount();
			if (vPages > 1) vBox.appendChild(makeButton('All ' + vPages + ' pages (.zip)', true));
			vTable.parentNode.insertBefore(vBox, vTable);
		}
		if (vBox) vBox.hidden = !vSettings.showDownload;
	}

	chrome.storage.local.get(kDefaults, (inStored) => {
		vSettings = Object.assign({}, kDefaults, inStored);
		apply();
	});

	// Live update when the popup changes a setting.
	chrome.storage.onChanged.addListener((inChanges) => {
		const vNext = Object.assign({}, vSettings);
		for (const vKey in inChanges) vNext[vKey] = inChanges[vKey].newValue;
		vSettings = vNext;
		apply();
	});

	// Rows loaded later (pagination / "show more" buttons).
	let vPending = false;
	new MutationObserver(() => {
		if (vPending) return;
		vPending = true;
		requestAnimationFrame(() => {
			vPending = false;
			addThumbnails();
			addDownloadButton();
		});
	}).observe(document.body, { childList: true, subtree: true });
})();
