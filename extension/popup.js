// CM-Extended - popup: reads and saves the settings, the content script reacts to the change.
const kDefaults = { showImages: true, imageHeight: 64, showDownload: true };
const vShow = document.getElementById('showImages');
const vDownload = document.getElementById('showDownload');
const vSize = document.getElementById('imageHeight');
const vLabel = document.getElementById('sizeLabel');

chrome.storage.local.get(kDefaults, (inStored) => {
	vShow.checked = inStored.showImages;
	vDownload.checked = inStored.showDownload;
	vSize.value = inStored.imageHeight;
	vLabel.textContent = inStored.imageHeight + 'px';
});

vShow.addEventListener('change', () => chrome.storage.local.set({ showImages: vShow.checked }));
vDownload.addEventListener('change', () => chrome.storage.local.set({ showDownload: vDownload.checked }));
vSize.addEventListener('input', () => {
	vLabel.textContent = vSize.value + 'px';
	chrome.storage.local.set({ imageHeight: Number(vSize.value) });
});

// The ZIP download needs access to the site and to its image server; offer to grant it when missing.
const kOrigins = { origins: ['https://www.cardmarket.com/*', 'https://product-images.s3.cardmarket.com/*'] };
const vGrant = document.getElementById('grant');
const vAsked = location.search.includes('grant'); // opened by the download button to ask for the access

// Show the button while access is missing; when opened just to ask, close once it is granted.
function onAccess(inGranted) {
	vGrant.hidden = inGranted;
	if (inGranted && vAsked) window.close();
}

chrome.permissions.contains(kOrigins, onAccess);
vGrant.addEventListener('click', () => chrome.permissions.request(kOrigins, onAccess));
