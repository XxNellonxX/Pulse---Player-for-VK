import { ChevronRight, LoaderCircle } from 'lucide-react'
import type { VkStatus } from './shared/contracts'

type Props = {
  status: VkStatus | null
  busy: boolean
  onConnect: () => void
  onAccount: () => void
}

/** A single route to the account panel. Status lives beside its label, not in a second card. */
export function AccountShortcut({ status, busy, onConnect, onAccount }: Props) {
  const connected = status?.state === 'connected'
  const pending = busy || ['connecting', 'waiting-login'].includes(status?.state ?? '')
  return <button
    type="button"
    className={'nav-item account-shortcut' + (connected ? ' connected' : '')}
    aria-label={connected ? 'Аккаунт VK, открыть настройки' : 'Войти в VK'}
    aria-busy={pending}
    disabled={busy}
    onClick={connected ? onAccount : () => void onConnect()}
  >
    <span className="account-prism" aria-hidden="true"><i /></span>
    <span className="account-shortcut-label">{connected ? 'Аккаунт VK' : 'Войти в VK'}</span>
    {pending ? <LoaderCircle size={14} className="spin" aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
  </button>
}

