import type { CSSProperties } from 'react'
import type { PulseDial } from './recommendations'
export const DIAL_RINGS = [
{ key: 'energy' as const, label: 'Энергия', min: 'Спокойно', max: 'Драйв', color: 'var(--accent)', radius: 81 },
{ key: 'dark' as const, label: 'Мрак', min: 'Светло', max: 'Глубоко', color: '#a39aff', radius: 61 },
{ key: 'novelty' as const, label: 'Новизна', min: 'Знакомое', max: 'Неизвестное', color: '#ffad90', radius: 41 }] as const
/** Fixed geometry, two markers per value. Each update changes a short arc and a translation. */
export function PulseDialView({ value, active, id, className = '' }: { value: PulseDial; active?: keyof PulseDial | null; id: string; className?: string }) {
const mark = (at: number, radius: number) => { const angle = at * Math.PI * 2 - Math.PI/2; return [100+Math.cos(angle)*radius,100+Math.sin(angle)*radius] }
return <svg className={'pulse-dial-view '+className} viewBox="0 0 200 200" role="img" aria-label={`Энергия ${Math.round(value.energy*100)}%, мрак ${Math.round(value.dark*100)}%, новизна ${Math.round(value.novelty*100)}%`}>
<defs><radialGradient id={id+'-core'} cx="35%" cy="25%" r="90%"><stop stopColor="var(--accent)" stopOpacity=".13"/><stop offset="1" stopColor="var(--accent)" stopOpacity="0"/></radialGradient></defs>
<circle cx="100" cy="100" r="92" fill={'url(#'+id+'-core)'}/><circle cx="100" cy="100" r="92" className="dial-rim"/>
{DIAL_RINGS.map(ring => { const length=Math.PI*2*ring.radius, progress=value[ring.key], x=mark(progress,ring.radius)[0], y=mark(progress,ring.radius)[1], zx=mark(0,ring.radius)[0], zy=mark(0,ring.radius)[1]; return <g key={ring.key} className={`dial-ring${active===ring.key?' is-dragging':''}`} style={{'--dial-color':ring.color} as CSSProperties}>
<circle cx="100" cy="100" r={ring.radius} className="dial-channel"/>
<path d={`M ${zx} ${zy} A ${ring.radius} ${ring.radius} 0 ${progress>.5?1:0} 1 ${x} ${y}`} fill="none" stroke={ring.color} strokeWidth="4.5" strokeLinecap="round" strokeOpacity={active && active!==ring.key ? '.40' : '.97'}/>
{[.25,.5,.75].map((t,i)=>{const [tx,ty]=mark(t,ring.radius); return <circle key={i} cx={tx} cy={ty} r=".85" className="dial-tick"/>})}
<g className="dial-knob" transform={`translate(${x} ${y})`}><circle r="6.5"/><circle r="2.1" fill={ring.color}/></g>
</g>})}
<circle cx="100" cy="100" r="27" className="dial-core"/>
<text x="100" y="90" textAnchor="middle" className="dial-activity">PULSE</text>
<text x="100" y="103" textAnchor="middle" className="dial-status">{active ? DIAL_RINGS.find(row=>row.key===active)!.label : 'Настроение'}</text>
<text x="100" y="118" textAnchor="middle" className="dial-reading">{active ? Math.round(value[active]*100)+'%' : 'Dial'}</text>
</svg>
}
