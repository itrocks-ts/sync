
const viewport = document.scrollingElement!

function updateFade()
{
	const remaining = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop
	viewport.toggleAttribute('data-scroll-more', remaining > 1)
}

window.addEventListener('resize', updateFade)
window.addEventListener('scroll', updateFade, { passive: true })
new ResizeObserver(updateFade).observe(document.querySelector('main')!)
updateFade()
