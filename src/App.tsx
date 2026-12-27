import { useState, type FormEvent } from 'react'
import AnalysisWorkspace from './AnalysisWorkspace'
import BotGame from './BotGame'
import {
  createCustomBot,
  loadBotProfiles,
  persistBotProfiles,
  type BotProfile,
} from './lib/bots'

type Tab = 'play' | 'puzzles' | 'learn' | 'watch' | 'more'
type Screen = Tab | 'bots' | 'analysis' | 'bot-game'

type IconName = 'play' | 'puzzle' | 'learn' | 'watch' | 'more' | 'bot' | 'board' | 'book' | 'back' | 'plus' | 'arrow'

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, React.ReactNode> = {
    play: <path d="M8 5.5v13l10-6.5-10-6.5Z" />,
    puzzle: <><path d="M8 4h3.2a2.3 2.3 0 1 1 4.6 0H19v4.2a2.3 2.3 0 1 0 0 4.6V17h-4.2a2.3 2.3 0 1 1-4.6 0H6v-4.2a2.3 2.3 0 1 0 0-4.6V4h2Z" /></>,
    learn: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21V5.5Z" /><path d="M4 17.5A2.5 2.5 0 0 1 6.5 15H20" /></>,
    watch: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m10 9 5 3-5 3V9Z" /></>,
    more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
    bot: <><path d="M12 3v3M8 6h8l2 4-2 10H8L6 10l2-4Z" /><path d="M9 11h.01M15 11h.01M9.5 15h5" /></>,
    board: <><rect x="4" y="4" width="16" height="16" rx="1" /><path d="M12 4v16M4 12h16M8 4v4H4m12-4v4h4M8 20v-4H4m12 4v-4h4" /></>,
    book: <><path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H20v18H7.5A2.5 2.5 0 0 0 5 22V4.5Z" /><path d="M5 18a2.5 2.5 0 0 1 2.5-2H20" /></>,
    back: <><path d="m15 18-6-6 6-6" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    arrow: <><path d="M5 12h14m-6-6 6 6-6 6" /></>,
  }

  return (
    <svg className="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  )
}

function PageHeader({ eyebrow, title, description }: { eyebrow?: string; title: string; description?: string }) {
  return (
    <div className="page-heading">
      {eyebrow && <span className="page-eyebrow">{eyebrow}</span>}
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
  )
}

function PlayHome({
  bots,
  onOpenBots,
  onOpenAnalysis,
  onNavigate,
  onPlayBot,
}: {
  bots: BotProfile[]
  onOpenBots: () => void
  onOpenAnalysis: () => void
  onNavigate: (tab: Tab) => void
  onPlayBot: (bot: BotProfile) => void
}) {
  return (
    <div className="page-stack">
      <PageHeader eyebrow="YOUR CHESS SPACE" title="Play" description="Choose a way to play, practise or study." />

      <section className="play-hero">
        <div className="play-hero-copy">
          <span className="feature-kicker">READY WHEN YOU ARE</span>
          <h2>Make your next move.</h2>
          <p>Play against a local chess engine or open your analysis board.</p>
          <div className="hero-actions">
            <button className="action-primary" onClick={onOpenBots}>Play a bot <Icon name="arrow" /></button>
            <button className="action-secondary" onClick={onOpenAnalysis}>Analysis board</button>
          </div>
        </div>
        <div className="hero-chess-mark" aria-hidden="true">♞</div>
      </section>

      <section className="rating-strip" aria-label="Ratings">
        {['Bullet', 'Blitz', 'Rapid', 'Daily'].map((rating) => (
          <div className="rating-item" key={rating}>
            <span>{rating}</span>
            <strong>—</strong>
          </div>
        ))}
      </section>

      <section className="content-section">
        <div className="section-heading-row"><h2>Choose your game</h2><button className="text-action" onClick={onOpenBots}>All bots</button></div>
        <div className="shortcut-grid">
          <button className="shortcut-card" onClick={onOpenBots}>
            <span className="shortcut-icon"><Icon name="bot" /></span>
            <strong>Play bots</strong>
            <small>Choose an opponent</small>
          </button>
          <button className="shortcut-card" onClick={() => onNavigate('puzzles')}>
            <span className="shortcut-icon"><Icon name="puzzle" /></span>
            <strong>Puzzles</strong>
            <small>Train your tactics</small>
          </button>
          <button className="shortcut-card" onClick={onOpenAnalysis}>
            <span className="shortcut-icon"><Icon name="board" /></span>
            <strong>Analysis</strong>
            <small>Explore any position</small>
          </button>
          <button className="shortcut-card" onClick={() => onNavigate('learn')}>
            <span className="shortcut-icon"><Icon name="learn" /></span>
            <strong>Learn</strong>
            <small>Study your games</small>
          </button>
        </div>
      </section>

      <section className="content-section">
        <div className="section-heading-row"><h2>Pick up and play</h2><button className="text-action" onClick={onOpenBots}>See all</button></div>
        <div className="featured-bots">
          {bots.slice(0, 3).map((bot) => (
            <article className="featured-bot" key={bot.id}>
              <span className="bot-avatar">{bot.name.slice(0, 1).toUpperCase()}</span>
              <div className="featured-bot-info"><strong>{bot.name}</strong><small>Rating {bot.rating}</small></div>
              <button className="mini-play" onClick={() => onPlayBot(bot)} aria-label={'Play ' + bot.name}><Icon name="play" /></button>
            </article>
          ))}
        </div>
      </section>
      <p className="local-note">Games against bots run on your device. No account or online pairing is required.</p>
    </div>
  )
}

function BotsPage({
  bots,
  onPlay,
  onAdd,
  onRemove,
}: {
  bots: BotProfile[]
  onPlay: (bot: BotProfile) => void
  onAdd: (name: string, rating: number, description: string) => void
  onRemove: (id: string) => void
}) {
  const [formOpen, setFormOpen] = useState(false)

  const submitBot = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const name = String(form.get('name') || '').trim()
    const rating = Number(form.get('rating') || 600)
    const description = String(form.get('description') || '').trim()
    if (!name) return
    onAdd(name, rating, description)
    event.currentTarget.reset()
    setFormOpen(false)
  }

  return (
    <div className="page-stack">
      <PageHeader eyebrow="PLAY" title="Bots" description="Pick an opponent. Add your own whenever you like." />
      <section className="bot-info-row">
        <div><strong>{bots.length} opponents</strong><small>Built-in and custom bots</small></div>
        <button className="action-primary compact" onClick={() => setFormOpen((value) => !value)}>
          <Icon name="plus" /> Add bot
        </button>
      </section>

      {formOpen && (
        <form className="add-bot-form" onSubmit={submitBot}>
          <div className="form-heading"><strong>Create a bot</strong><button type="button" className="text-action" onClick={() => setFormOpen(false)}>Cancel</button></div>
          <label>Bot name<input name="name" required maxLength={24} placeholder="e.g. Night Owl" /></label>
          <div className="form-split">
            <label>Approx. rating<input name="rating" type="number" min="100" max="3000" defaultValue="800" /></label>
            <label>Personality<input name="description" maxLength={100} placeholder="Calm, tactical, aggressive…" /></label>
          </div>
          <p className="form-hint">The rating sets an approximate local engine difficulty. It is not an online rating.</p>
          <button className="action-primary form-submit" type="submit">Save bot</button>
        </form>
      )}

      <div className="bot-list">
        {bots.map((bot) => (
          <article className="bot-card" key={bot.id}>
            <div className="bot-card-top">
              <span className={'bot-avatar bot-avatar-' + (bot.custom ? 'custom' : bot.id)}>{bot.name.slice(0, 1).toUpperCase()}</span>
              <div className="bot-card-info">
                <strong>{bot.name}</strong>
                <span>Rating {bot.rating} <i>{bot.custom ? 'CUSTOM' : 'BOT'}</i></span>
              </div>
              {bot.custom && <button className="remove-bot" onClick={() => onRemove(bot.id)} aria-label={'Remove ' + bot.name}>×</button>}
            </div>
            <p>{bot.description}</p>
            <div className="bot-card-bottom">
              <span className="bot-strength">Engine level {bot.depth}</span>
              <button className="action-primary bot-play-button" onClick={() => onPlay(bot)}>Play <Icon name="arrow" /></button>
            </div>
          </article>
        ))}
      </div>
      <p className="local-note">Custom bots are saved on this device and stay available after reopening cheass.</p>
    </div>
  )
}

function PuzzlesPage({ onOpenAnalysis }: { onOpenAnalysis: () => void }) {
  return (
    <div className="page-stack">
      <PageHeader eyebrow="TRAIN" title="Puzzles" description="Sharpen your calculation and tactical vision." />
      <section className="empty-feature">
        <span className="empty-feature-icon"><Icon name="puzzle" /></span>
        <h2>Puzzle training</h2>
        <p>A puzzle set is not connected yet. The page is ready for a puzzle source without changing the app navigation.</p>
        <button className="action-primary" onClick={onOpenAnalysis}>Open analysis board <Icon name="arrow" /></button>
      </section>
      <section className="simple-info-card">
        <strong>Already have a position?</strong>
        <p>Open the analysis board, load a FEN or PGN, and explore the best continuations with Stockfish.</p>
      </section>
    </div>
  )
}

function LearnPage({ onOpenAnalysis }: { onOpenAnalysis: () => void }) {
  return (
    <div className="page-stack">
      <PageHeader eyebrow="STUDY" title="Lessons" description="Understand your games with the tools already inside cheass." />
      <div className="lesson-list">
        <button className="lesson-card" onClick={onOpenAnalysis}><span className="lesson-number">01</span><span><strong>Read the evaluation</strong><small>Understand the score, depth and candidate lines.</small></span><Icon name="arrow" /></button>
        <button className="lesson-card" onClick={onOpenAnalysis}><span className="lesson-number">02</span><span><strong>Explore openings</strong><small>Compare common continuations in the opening explorer.</small></span><Icon name="arrow" /></button>
        <button className="lesson-card" onClick={onOpenAnalysis}><span className="lesson-number">03</span><span><strong>Review your mistakes</strong><small>Import a PGN and run a full game review.</small></span><Icon name="arrow" /></button>
      </div>
    </div>
  )
}

function WatchPage() {
  return (
    <div className="page-stack">
      <PageHeader eyebrow="DISCOVER" title="Watch" description="Chess content and games, collected in one place." />
      <section className="empty-feature watch-empty">
        <span className="empty-feature-icon"><Icon name="watch" /></span>
        <h2>No videos yet</h2>
        <p>A video feed has not been connected. The Watch section is kept separate so a feed can be added later without rebuilding navigation.</p>
      </section>
    </div>
  )
}

function MorePage({ onOpenAnalysis, onOpenBots }: { onOpenAnalysis: () => void; onOpenBots: () => void }) {
  const entries = [
    { icon: 'board' as const, title: 'Analysis board', detail: 'Stockfish, board editor and PGN review', action: onOpenAnalysis },
    { icon: 'bot' as const, title: 'Manage bots', detail: 'Add or remove your custom opponents', action: onOpenBots },
    { icon: 'book' as const, title: 'About cheass', detail: 'A local-first chess workspace', action: () => window.alert('cheass · local-first chess tools') },
  ]
  return (
    <div className="page-stack">
      <PageHeader eyebrow="MORE" title="More" description="Your tools and app settings." />
      <div className="more-list">
        {entries.map((entry) => (
          <button className="more-row" key={entry.title} onClick={entry.action}>
            <span className="more-row-icon"><Icon name={entry.icon} /></span>
            <span><strong>{entry.title}</strong><small>{entry.detail}</small></span>
            <Icon name="arrow" />
          </button>
        ))}
      </div>
      <div className="about-card"><strong>cheass</strong><span>Version 0.3 · Local-first chess</span></div>
    </div>
  )
}

const NAV_ITEMS: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'play', label: 'Play', icon: 'play' },
  { id: 'puzzles', label: 'Puzzles', icon: 'puzzle' },
  { id: 'learn', label: 'Lessons', icon: 'learn' },
  { id: 'watch', label: 'Watch', icon: 'watch' },
  { id: 'more', label: 'More', icon: 'more' },
]

export default function App() {
  const [screen, setScreen] = useState<Screen>('play')
  const [activeTab, setActiveTab] = useState<Tab>('play')
  const [returnTab, setReturnTab] = useState<Tab>('play')
  const [bots, setBots] = useState<BotProfile[]>(() => loadBotProfiles())
  const [selectedBot, setSelectedBot] = useState<BotProfile | null>(null)

  const navigate = (tab: Tab) => {
    setActiveTab(tab)
    setScreen(tab)
  }
  const openAnalysis = () => {
    setReturnTab(activeTab)
    setScreen('analysis')
  }
  const openBots = () => {
    setActiveTab('play')
    setScreen('bots')
  }
  const playBot = (bot: BotProfile) => {
    setSelectedBot(bot)
    setScreen('bot-game')
  }
  const addBot = (name: string, rating: number, description: string) => {
    const next = [...bots, createCustomBot(name, rating, description)]
    setBots(next)
    persistBotProfiles(next)
  }
  const removeBot = (id: string) => {
    const next = bots.filter((bot) => bot.id !== id)
    setBots(next)
    persistBotProfiles(next)
  }

  if (screen === 'analysis') {
    return <AnalysisWorkspace onExit={() => setScreen(returnTab)} />
  }
  if (screen === 'bot-game' && selectedBot) {
    return <BotGame bot={selectedBot} onExit={() => setScreen('bots')} />
  }

  const navActive = screen === 'bots' ? 'play' : screen as Tab

  return (
    <div className="mobile-app">
      <header className="mobile-topbar">
        <button className="mobile-brand" onClick={() => navigate('play')} aria-label="cheass home">cheass<span>.</span></button>
        <div className="mobile-topbar-actions">
          <span className="local-status">LOCAL</span>
          <button className="profile-button" onClick={() => navigate('more')} aria-label="More options">F</button>
        </div>
      </header>

      <main className="mobile-content" key={screen}>
        {screen === 'play' && <PlayHome bots={bots} onOpenBots={openBots} onOpenAnalysis={openAnalysis} onNavigate={navigate} onPlayBot={playBot} />}
        {screen === 'bots' && <BotsPage bots={bots} onPlay={playBot} onAdd={addBot} onRemove={removeBot} />}
        {screen === 'puzzles' && <PuzzlesPage onOpenAnalysis={openAnalysis} />}
        {screen === 'learn' && <LearnPage onOpenAnalysis={openAnalysis} />}
        {screen === 'watch' && <WatchPage />}
        {screen === 'more' && <MorePage onOpenAnalysis={openAnalysis} onOpenBots={openBots} />}
      </main>

      <nav className="mobile-bottom-nav" aria-label="Main navigation">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            className={'mobile-nav-item' + (navActive === item.id ? ' active' : '')}
            onClick={() => navigate(item.id)}
            aria-current={navActive === item.id ? 'page' : undefined}
          >
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
