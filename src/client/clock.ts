
export class Clock
{

	private calibrated = false
	private last    = 0
	private offset  = 0
	private samples : { delay: number, offset: number }[] = []

	measure(sent: number, server: number, received = this.local()): void
	{
		if (!Number.isFinite(sent) || !Number.isFinite(server) || (received < sent)) return
		const delay = received - sent
		this.samples.push({ delay, offset: server - (sent + delay / 2) })
		if (this.samples.length > 5) {
			this.samples.shift()
		}
		this.offset = this.samples.reduce((best, current) => (current.delay < best.delay) ? current : best).offset
	}

	local(): number
	{
		return performance.timeOrigin + performance.now()
	}

	seal(): number
	{
		if (this.calibrated) return 0
		this.calibrated = true
		this.last += this.offset
		return this.offset
	}

	now(): number
	{
		this.last = Math.max(this.last + 0.001, this.local() + (this.calibrated ? this.offset : 0))
		return this.last
	}

}
