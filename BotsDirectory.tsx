import { useState, type FormEvent } from 'react'
import type { BotProfile } from './src/lib/bots'

export default function BotsDirectory({
  bots,
  onAdd,
  onRemove,
  onPlay,
}: {
  bots: BotProfile[]
  onAdd: (name: string, rating: number, description: string) => void
  onRemove: (id: string) => void
  onPlay: (bot: BotProfile) => void
}) {
  const [formOpen, setFormOpen] = useState(false)

  const submitBot = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const rating = Number(form.get('rating') || 800)
    const description = String(form.get('description') || '').trim()
    if (!name) return
    onAdd(name, rating, description)
    event.currentTarget.reset()
    setFormOpen(false)
  }

  return (
    <div className="bot-directory">
      <div className="page-heading bot-directory-heading">
        <div><h1>Bots</h1><p>Choose an opponent or create your own.</p></div>
        <button className="bot-add-button" onClick={() => setFormOpen((value) => !value)}>＋ Add bot</button>
      </div>
      {formOpen && (
        <form className="bot-create-form" onSubmit={submitBot}>
          <div className="bot-create-title"><strong>Create a bot</strong><button type="button" onClick={() => setFormOpen(false)}>Cancel</button></div>
          <label>Bot name<input name="name" required maxLength={24} placeholder="e.g. Night Owl" /></label>
          <div className="bot-create-fields">
            <label>Approx. rating<input name="rating" type="number" min="100" max="3000" defaultValue="800" /></label>
            <label>Personality<input name="description" maxLength={100} placeholder="Calm, tactical, aggressive…" /></label>
          </div>
          <p>Rating controls the local engine depth. It is an estimate, not an online rating.</p>
          <button className="bot-save-button" type="submit">Save bot</button>
        </form>
      )}
      <div className="bot-directory-grid">
        {bots.map((bot) => (
          <article className="bot-card" key={bot.id}>
            <div className="bot-card-head">
              <span className={'bot-avatar' + (bot.custom ? ' custom' : '')}>{bot.name.slice(0, 1).toUpperCase()}</span>
              <div><strong>{bot.name}</strong><small>Rating {bot.rating} · {bot.custom ? 'CUSTOM' : 'BOT'}</small></div>
              {bot.custom && <button className="bot-remove-button" onClick={() => onRemove(bot.id)} aria-label={'Remove ' + bot.name}>×</button>}
            </div>
            <p>{bot.description}</p>
            <div className="bot-card-foot">
              <span>Engine level {bot.depth}</span>
              <button onClick={() => onPlay(bot)}>Play <span>›</span></button>
            </div>
          </article>
        ))}
      </div>
      <p className="bot-directory-note">Custom bots are stored on this device. You can add or remove them at any time.</p>
    </div>
  )
}
