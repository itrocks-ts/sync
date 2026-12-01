
export interface RuntimeSnapshot
{
	dashboardPort?: number
	managed: boolean
	observedAt: number
	reference: { heartbeat: number, id: string, port: number } | null
	servers: ServerRecord[]
	unavailable?: boolean
}

export interface ServerRecord
{
	heartbeat: number
	id: string
	port?: number
	reason?: string
	startedAt: number
	state: 'active' | 'standby' | 'stopped'
}
