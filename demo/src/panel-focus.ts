
if (window.parent !== window) {
	const notify = () => window.parent.postMessage({ type: 'demo-panel-focus' }, location.origin)
	document.addEventListener('focusin', notify)
	document.addEventListener('pointerdown', notify)
	window.addEventListener('focus', notify)
}
