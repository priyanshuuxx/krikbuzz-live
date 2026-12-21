import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const api = async (path, options = {}) => { const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } }); const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Request failed'); return data; };
const fmtTime = (stamp) => new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(stamp));

const readCache = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};
const initials = (name) => name?.split(' ').map((part) => part[0]).join('').slice(0, 2) || '—';
const mergeMessages = (old, recent) => [...new Map([...old, ...recent].map((message) => [message.id, message])).values()]
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-100);

function outcomeClass(ball) {
  if (ball.wicket) return 'wicket';
  if (Object.keys(ball.extras || {}).length) return 'extra';
  if (ball.runs === 4) return 'boundary';
  return ball.runs === 6 ? 'six' : '';
}

function commentaryFor(ball) {
  const outcome = outcomeClass(ball);
  const text = outcome === 'wicket' ? `Wicket. ${ball.batter} is dismissed.`
    : outcome === 'extra' ? `${ball.label} · ${ball.totalRuns} added to the total.`
    : ball.runs ? `${ball.batter} scores ${ball.runs} ${ball.runs === 1 ? 'run' : 'runs'}.`
    : `Dot ball to ${ball.batter}.`;
  return { seq: ball.seq, text, outcome, timestamp: ball.timestamp, generated: false };
}

function App() {
  const [match, setMatch] = useState(() => readCache('krikbuzz-last-score')); const [balls, setBalls] = useState([]); const [commentary, setCommentary] = useState([]); const [connected, setConnected] = useState(false); const [online, setOnline] = useState(() => navigator.onLine); const [user, setUser] = useState(() => JSON.parse(localStorage.getItem('krikbuzz-user') || 'null')); const [token, setToken] = useState(() => localStorage.getItem('krikbuzz-token') || ''); const [authOpen, setAuthOpen] = useState(false); const [authMode, setAuthMode] = useState('login'); const [leaderboard, setLeaderboard] = useState([]); const [chat, setChat] = useState([]); const [ask, setAsk] = useState(''); const [answer, setAnswer] = useState(''); const [toast, setToast] = useState(''); const [voiceListening, setVoiceListening] = useState(false); const [activeTab, setActiveTab] = useState('commentary'); const lastSeq = useRef(0);
  const [summaries, setSummaries] = useState([]);
  const [history, setHistory] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [ready, setReady] = useState(false);
  const dialog = useRef(null);
  const refreshPredictions = (id) => token
    ? api(`/api/matches/${id}/predictions`, { headers: { Authorization: `Bearer ${token}` } }).then(setHistory)
    : Promise.resolve();
  const refreshExtras = (id) => Promise.allSettled([
    api(`/api/matches/${id}/chat`).then(({ messages }) => setChat((existing) => mergeMessages(messages, existing))),
    api(`/api/matches/${id}/leaderboard`).then(({ leaderboard }) => setLeaderboard(leaderboard)),
    api(`/api/matches/${id}/summaries`).then(({ summaries }) => setSummaries(summaries)),
    api(`/api/matches/${id}/commentary`).then(({ commentary: archive }) => setCommentary((old) => old.map((item) => {
      const generated = archive.find((row) => row.seq === item.seq && row.generated);
      return generated ? { ...item, ...generated } : item;
    })))
  ]);
  const load = async () => {
    try {
      setLoadError(false);
      const [snapshot] = await api('/api/matches');
      const { balls: history } = await api(`/api/matches/${snapshot.id}/balls?since=${Math.max(0, (snapshot.seq ?? 0) - 32)}`);
      if (!ready) {
        lastSeq.current = history.at(-1)?.seq ?? snapshot.seq ?? 0;
        setBalls(history.slice(-32));
        setCommentary(history.slice(-12).reverse().map(commentaryFor));
      }
      setMatch((old) => old?.seq > snapshot.seq ? old : snapshot);
      setReady(true);
      void refreshExtras(snapshot.id);
    } catch {
      const cached = readCache('krikbuzz-last-score');
      if (cached) setMatch((old) => old ?? cached);
      else setLoadError(true);
    }
  };
  useEffect(() => {
    const goOnline = () => { setOnline(true); if (!ready) void load(); };
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    if (!ready) void load();
    if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, [ready]);
  useEffect(() => { if (match) localStorage.setItem('krikbuzz-last-score', JSON.stringify(match)); }, [match]);
  useEffect(() => {
    if (!match?.id || !ready || !online) return;
    const id = match.id;
    let stopped = false;
    let timer;
    let ws;
    let delay = 350;
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    function connect() {
      ws = new WebSocket(`${protocol}://${location.host}/ws?matchId=${id}&since=${lastSeq.current}`);
      ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.type === 'connected') {
          if (message.latestSeq < lastSeq.current) {
            lastSeq.current = 0;
            setBalls([]);
            setCommentary([]);
          }
          setConnected(true);
          delay = 350;
          void refreshExtras(id);
        }
        if (message.type === 'ball') {
          if (message.seq <= lastSeq.current) return;
          if (message.seq !== lastSeq.current + 1) { ws.close(4000, 'Recover missed deliveries'); return; }
          lastSeq.current = message.seq;
          setBalls((old) => [...old, message].slice(-32));
          setMatch((old) => old?.seq > message.seq ? old : {
            ...old, seq: message.seq, cycle: message.cycle, score: message.score, updatedAt: message.timestamp
          });
          setCommentary((old) => [commentaryFor(message), ...old].slice(0, 12));
          if (message.inningsEnded) api('/api/matches').then(([snapshot]) =>
            setMatch((old) => old.seq > snapshot.seq ? old : snapshot)).catch(() => {});
        }
        if (message.type === 'commentary') setCommentary((old) => old.map((item) =>
          item.seq === message.seq ? { ...item, text: message.text, generated: message.generated } : item));
        if (message.type === 'chat') setChat((old) => mergeMessages(old, [message.message]));
        if (message.type === 'leaderboard' || message.type === 'summary') void refreshExtras(id);
      };
      ws.onclose = () => {
        if (stopped) return;
        setConnected(false);
        timer = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 5000);
      };
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      setConnected(false);
      ws?.close();
    };
  }, [match?.id, online, ready]);
  useEffect(() => {
    if (authOpen) dialog.current?.showModal();
  }, [authOpen]);
  useEffect(() => {
    if (activeTab !== 'predictions' || !match?.id) return;
    void refreshPredictions(match.id).catch(() => {});
  }, [activeTab, match?.id, match?.score.overs, token]);
  const recent = useMemo(() => balls.slice(-8), [balls]);
  const battingRows = useMemo(() => Object.entries(match?.score?.batterStats || {}).map(([name, stats]) => ({ name, ...stats, sr: stats.balls ? ((stats.runs / stats.balls) * 100).toFixed(1) : '0.0' })), [match]);
  const bowlingRows = useMemo(() => Object.entries(match?.score?.bowlerStats || {}).map(([name, stats]) => ({ name, ...stats, economy: stats.balls ? ((stats.runs / (stats.balls / 6))).toFixed(2) : '0.00' })), [match]);
  const boundaryCount = (match?.score?.boundaries?.fours || 0) + (match?.score?.boundaries?.sixes || 0);
  if (!match) return <div className="boot"><img className="brand-icon" src="/icon.svg" alt="Krikbuzz Live" />
    {loadError ? <><p role="alert">The live score is unavailable.</p><button className="quiet-button" onClick={load}>Try again</button></>
      : <p role="status">Loading the live centre…</p>}
  </div>;
  const submitAuth = async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); try { const data = await api(`/api/auth/${authMode === 'login' ? 'login' : 'signup'}`, { method: 'POST', body: JSON.stringify({ email: form.get('email'), password: form.get('password'), name: form.get('name') }) }); setToken(data.token); setUser(data.user); localStorage.setItem('krikbuzz-token', data.token); localStorage.setItem('krikbuzz-user', JSON.stringify(data.user)); setAuthOpen(false); setToast(`Welcome, ${data.user.name}`); } catch (e) { setToast(e.message); } };
  const sendChat = async (event) => { event.preventDefault(); const form = event.currentTarget; const text = form.elements.text.value; if (!token) return setAuthOpen(true); try { const data = await api(`/api/matches/${match.id}/chat`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ text }) }); setChat((old) => mergeMessages(old, [data.message])); form.reset(); } catch (e) { setToast(e.message); } };
  const makePrediction = async (bucket) => { if (!token) return setAuthOpen(true); try { await api(`/api/matches/${match.id}/predictions`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ innings: match.score.innings, over: Number(match.score.overs.split('.')[0]) + 1, bucket }) }); setToast('Prediction locked in'); void refreshPredictions(match.id).catch(() => {}); } catch (e) { setToast(e.message); } };
  const askMatch = async (event) => { event.preventDefault(); try { const data = await api(`/api/matches/${match.id}/ask`, { method: 'POST', body: JSON.stringify({ question: ask }) }); setAnswer(data); } catch (e) { setToast(e.message); } };
  const askByVoice = () => { const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition; if (!Recognition) return setToast('Voice input is not supported in this browser'); const recognition = new Recognition(); recognition.lang = 'en-IN'; recognition.interimResults = false; recognition.onstart = () => setVoiceListening(true); recognition.onend = () => setVoiceListening(false); recognition.onerror = () => { setVoiceListening(false); setToast('Microphone access was unavailable'); }; recognition.onresult = (event) => setAsk(event.results[0][0].transcript); recognition.start(); };
  const enablePush = async () => { if (!token) return setAuthOpen(true); try { const config = await api('/api/push/config'); if (!config.configured) return setToast('Wicket alerts need VAPID keys on the server'); if (!('serviceWorker' in navigator) || !('PushManager' in window)) return setToast('Push notifications are not supported here'); const permission = await Notification.requestPermission(); if (permission !== 'granted') return setToast('Notification permission was not granted'); const registration = await navigator.serviceWorker.ready; const key = Uint8Array.from(atob(config.publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)); const subscription = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); await api('/api/push/subscribe', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ subscription }) }); setToast('Wicket alerts enabled'); } catch (e) { setToast(e.message); } };
  return <div className="app-shell">
    <header className="topbar"><a className="wordmark" href="/"><img className="brand-icon" src="/icon.svg" alt="" /> <span>Krikbuzz</span> <em>LIVE</em></a><nav><a className="active" href="#live">Live centre</a><a href="#match-sections" onClick={() => setActiveTab('scorecard')}>Scorecard</a><a href="#assistant">Ask the Match</a></nav><div className="header-actions"><a className="mobile-ask" href="#assistant">Ask</a><span className={`status-pill ${connected && online ? 'online' : ''}`}><i />{!online ? 'Offline' : connected ? 'Live' : 'Reconnecting'}</span><button className="avatar" onClick={() => setAuthOpen(true)} aria-label="Open fan account">{user?.name?.[0] || 'F'}</button></div></header>
    <main id="live"><section className="hero-grid"><div className="score-hero"><div className="eyebrow"><span className="live-dot" /> Simulated live match <span className="muted">· Updated {fmtTime(match.updatedAt)}</span></div><div className="match-title"><div><h1>{match.teams[0].name} <span>vs</span> {match.teams[1].name}</h1><p>Krikbuzz Invitational · Innings {match.score.innings}</p></div><span className="match-badge">DEMO MATCH</span></div><div className="score-row" data-sequence={match.seq}><div className="team-flag">{match.teams[match.score.innings - 1]?.short}</div><div className="score-number">{match.score.runs}<small>/{match.score.wickets}</small></div><div className="score-meta"><strong>{match.score.overs} overs</strong><span>CRR {Number(match.score.runRate || 0).toFixed(2)}</span></div><div className="score-divider" /><div className="score-meta"><span>{match.score.target ? `Target ${match.score.target}` : 'Current bowler'}</span><strong>{match.score.target ? `RRR ${match.score.requiredRunRate?.toFixed(2) ?? '—'}` : (balls.at(-1)?.bowler || '—')}</strong></div></div><div className="recent-balls"><span className="label">RECENT</span>{recent.map((ball) => <span key={ball.seq} aria-label={commentaryFor(ball).text} className={`ball-chip ${outcomeClass(ball)}`}>{ball.label}</span>)}<span className="last-seq">SEQ {lastSeq.current}</span></div></div><aside className="prediction-card"><div className="card-kicker"><span>Next over</span><span className="lock-icon" >Closes at first ball</span></div><h2>How many runs?</h2><p>{Math.floor(match.score.legalBalls / 6) >= 9 ? 'Final over · predictions closed' : 'Predict the total for the upcoming over'}</p><div className="prediction-options">{['0-5', '6-10', '11+'].map((bucket) => <button key={bucket} disabled={!online || Math.floor(match.score.legalBalls / 6) >= 9} onClick={() => makePrediction(bucket)}><strong>{bucket}</strong><small>runs</small></button>)}</div><div className="prediction-foot"><span>+10 pts exact</span><span>+3 pts adjacent</span></div></aside></section>
    <div id="match-sections" className="tab-bar" role="tablist" aria-label="Match sections">
      {[['commentary', 'Commentary'], ['scorecard', 'Scorecard'], ['analysis', 'Analysis'], ['predictions', 'Predictions'], ['fan', 'Fan discussion']].map(([id, label], index) =>
        <button key={id} id={`tab-${id}`} role="tab" aria-controls={`panel-${id}`} aria-selected={activeTab === id}
          tabIndex={activeTab === id ? 0 : -1} className={activeTab === id ? 'selected' : ''} onClick={() => setActiveTab(id)}
          onKeyDown={(event) => {
            const keys = { ArrowLeft: (index + 4) % 5, ArrowRight: (index + 1) % 5, Home: 0, End: 4 };
            if (!(event.key in keys)) return;
            event.preventDefault();
            const target = event.currentTarget.parentElement.children[keys[event.key]];
            target.click();
            target.focus();
          }}>{label}</button>)}
    </div>
    <div className="content-grid"><section hidden={activeTab !== 'commentary'} role="tabpanel" aria-labelledby="tab-commentary" id="panel-commentary" className="feed-panel panel"><div className="panel-head"><div><span className="section-label">LIVE FEED</span><h2>Ball by ball</h2></div><button className="quiet-button" onClick={() => load()}>↻ Sync</button></div><div className="feed-list">{commentary.length ? commentary.map((item) => <article className={`feed-item ${item.outcome}`} key={`${item.seq}-${item.timestamp}`}><div className="feed-seq">{item.seq}<span /></div><div><p>{item.text}</p><time>{fmtTime(item.timestamp)} · {item.generated ? 'AI commentary' : 'Match feed'}</time></div></article>) : <div className="empty">Waiting for the first delivery…</div>}</div></section><aside className="side-stack"><section className="panel compact-panel"><div className="panel-head"><div><span className="section-label">SCORECARD</span><h2>At the crease</h2></div></div><div className="player-row"><div className="player-avatar">{initials(match.score.striker)}</div><div><strong>{match.score.striker} <span className="strike">*</span></strong><small>On strike</small></div><b>{battingRows.find((row) => row.name === match.score.striker)?.runs ?? '—'}</b></div><div className="player-row"><div className="player-avatar alt">{initials(match.score.nonStriker)}</div><div><strong>{match.score.nonStriker}</strong><small>Non-striker</small></div><b>{battingRows.find((row) => row.name === match.score.nonStriker)?.runs ?? '—'}</b></div><div className="card-statline"><span>Extras <b>{Object.values(match.score.extras).reduce((a, b) => a + b, 0)}</b></span><span>4s <b>{match.score.boundaries.fours}</b></span><span>6s <b>{match.score.boundaries.sixes}</b></span></div></section><section className="panel compact-panel leaderboard" id="panel-predictions" role={activeTab === 'predictions' ? 'tabpanel' : undefined} aria-labelledby="tab-predictions"><div className="panel-head"><div><span className="section-label">PREDICTIONS</span><h2>Live leaderboard</h2></div><span className="tiny-live">LIVE</span></div>{leaderboard.length ? leaderboard.slice(0, 4).map((row) => <div className="rank-row" key={row.userId}><span>{String(row.rank).padStart(2, '0')}</span><strong>{row.name}</strong><b>{row.points}<small> pts</small></b></div>) : <div className="empty small">Be first on the board.</div>}{activeTab === 'predictions' && history && <div className="prediction-history">
      <h3>Your predictions</h3><p>{history.settled ? `${history.correct} of ${history.settled} settled predictions exact` : 'No settled predictions yet.'}</p>
      {history.predictions.map((entry) => <div className="rank-row" key={`${entry.cycle}:${entry.innings}:${entry.over}`}>
        <span>{entry.innings}.{entry.over + 1}</span><strong>{entry.bucket} runs</strong><b>{entry.settled ? `${entry.points} pts` : 'Pending'}</b>
      </div>)}
    </div>}</section></aside></div>
    {activeTab === 'scorecard' && <section id="panel-scorecard" role="tabpanel" aria-labelledby="tab-scorecard" className="detail-panel panel"><div className="panel-head"><div><span className="section-label">SCORECARD</span><h2>Innings summary</h2></div><span className="table-note">Live data · {match.score.overs} overs</span></div><div className="tables-grid"><div><h3>Batting</h3><table className="score-table"><thead><tr><th>Batter</th><th>R</th><th>B</th><th>SR</th></tr></thead><tbody>{battingRows.map((row) => <tr key={row.name}><th>{row.name}{row.name === match.score.striker ? ' *' : ''}</th><td>{row.runs}</td><td>{row.balls}</td><td>{row.sr}</td></tr>)}</tbody></table></div><div><h3>Bowling</h3><table className="score-table"><thead><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th></tr></thead><tbody>{bowlingRows.map((row) => <tr key={row.name}><th>{row.name}</th><td>{Math.floor(row.balls / 6)}.{row.balls % 6}</td><td>{row.runs}</td><td>{row.wickets}</td></tr>)}</tbody></table></div></div></section>}
    {activeTab === 'analysis' && <section id="panel-analysis" role="tabpanel" aria-labelledby="tab-analysis" className="detail-panel panel analysis-panel"><div className="panel-head"><div><span className="section-label">ANALYSIS</span><h2>Match pulse</h2></div><span className="table-note">Calculated from live events</span></div><div className="analysis-grid"><div><span>Current run rate</span><strong>{Number(match.score.runRate || 0).toFixed(2)}</strong></div><div><span>Boundaries</span><strong>{boundaryCount}</strong></div><div><span>Wickets</span><strong>{match.score.wickets}</strong></div><div><span>Extras</span><strong>{Object.values(match.score.extras).reduce((a, b) => a + b, 0)}</strong></div></div>{summaries.length > 0 && <div className="innings-highlights"><h3>Innings highlights</h3>{summaries.slice(-2).reverse().map((summary) => <article key={summary.id}><strong>Innings {summary.innings} · {summary.generated ? 'AI-selected' : 'Match facts'}</strong><ul>{summary.highlights.map((highlight) => <li key={highlight}>{highlight}</li>)}</ul></article>)}</div>}</section>}
    <div className="lower-grid"><section className="panel chat-panel" hidden={activeTab !== 'fan'} role="tabpanel" id="panel-fan" aria-labelledby="tab-fan"><div className="panel-head"><div><span className="section-label">FAN CHAT</span><h2>Talk cricket</h2></div><span className="online-count">● {connected ? 'Connected' : 'Offline'}</span></div><div className="chat-list">{chat.slice(-5).map((message) => <div className="chat-message" key={message.id}><div className="chat-avatar">{message.name[0]}</div><div><strong>{message.name}</strong><time>{fmtTime(message.createdAt)}</time><p>{message.text}</p></div></div>)}{!chat.length && <div className="empty">Sign in to start the conversation.</div>}</div><form className="chat-form" onSubmit={sendChat}><input name="text" maxLength="280" placeholder={user ? 'Share your take…' : 'Sign in to join chat'} aria-label="Chat message" /><button aria-label="Send message">↗</button></form></section><section className="panel assistant-panel" id="assistant"><div className="assistant-orbit" aria-hidden="true" /><span className="section-label">AI MATCH ASSISTANT</span><h2>Ask the Match</h2><p>Grounded in the verified live score, not guesswork.</p><div className="suggestions"><button onClick={() => setAsk('Who is the top scorer?')}>Top scorer</button><button onClick={() => setAsk('What is the current run rate?')}>Run rate</button><button onClick={() => setAsk('How many boundaries were scored?')}>Boundaries</button></div><form className="ask-form" onSubmit={askMatch}><input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask about this match…" aria-label="Ask the Match question" /><button type="button" className="voice-button" onClick={askByVoice}>{voiceListening ? 'Listening…' : 'Voice'}</button><button>Ask ↗</button></form><button className="push-button" onClick={enablePush}>Enable wicket alerts</button>{answer && <div className="answer"><span>ANSWER</span><p>{answer.answer}</p><small>Source: persisted sequence {answer.sourceSeq}</small></div>}</section></div>
    </main><footer><span className="wordmark">Krikbuzz <em>LIVE</em></span><span>Built for the rhythm of the game.</span><span>● {!online ? 'Offline · last sync saved' : connected ? 'All systems live' : 'Catching up'}</span></footer>
    {toast && <div className="toast" role="status">{toast} <button aria-label="Dismiss notice" onClick={() => setToast('')}>×</button></div>}
    {authOpen && <dialog ref={dialog} className="account-dialog" aria-labelledby="account-title" onClose={() => setAuthOpen(false)}><form className="auth-modal" onSubmit={submitAuth}><button type="button" className="modal-close" aria-label="Close fan account" onClick={() => dialog.current.close()}>×</button><span className="section-label">FAN ACCOUNT</span><h2 id="account-title">{authMode === 'login' ? 'Welcome back.' : 'Join the live centre.'}</h2><p>{authMode === 'login' ? 'Sign in to predict, chat and climb the board.' : 'Create a fan account in seconds.'}</p>{authMode === 'signup' && <input aria-label="Display name" name="name" placeholder="Display name" required minLength="2" />}{<input aria-label="Email address" autoComplete="email" name="email" type="email" placeholder="Email address" required />}{<input aria-label="Password" name="password" type="password" placeholder="Password (8+ characters)" required minLength="8" />}<button className="primary-button">{authMode === 'login' ? 'Sign in' : 'Create account'} ↗</button><button type="button" className="switch-auth" onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}>{authMode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}</button></form></dialog>}
  </div>;
}

createRoot(document.getElementById('root')).render(<App />);
