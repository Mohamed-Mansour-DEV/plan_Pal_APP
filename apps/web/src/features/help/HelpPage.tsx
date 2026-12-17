import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AVAILABILITY_LABELS, HELP_TOPICS, searchHelp, type HelpTopic } from './content';
import './help.css';

function Topic({ topic, open, onToggle }: { topic: HelpTopic; open: boolean; onToggle: (open: boolean) => void }) {
  return (
    <details className="help-topic" id={topic.id} open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary>
        <h2>{topic.title}</h2>
        {topic.availability !== 'free' && <span className="pp-tag">{AVAILABILITY_LABELS[topic.availability]}</span>}
      </summary>
      <div className="help-body">
        <p>{topic.intro}</p>
        {topic.terms && <dl>{topic.terms.map((term) => <div key={term.name}><dt>{term.name}</dt><dd>{term.text}</dd></div>)}</dl>}
        {topic.steps && <ol>{topic.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
        {topic.examples && <>
          <h3>Examples</h3>
          <dl>{topic.examples.map((example) => <div key={example.say}><dt>“{example.say}”</dt><dd>{example.does}</dd></div>)}</dl>
        </>}
        {topic.notes && <>
          <h3>Good to know</h3>
          <ul>{topic.notes.map((note) => <li key={note}>{note}</li>)}</ul>
        </>}
        {topic.link && <Link className="pp-btn" to={topic.link.to}>{topic.link.label}</Link>}
      </div>
    </details>
  );
}

/** HLP-01. Help text ships with the app, so it needs no account and no request. */
export function HelpPage() {
  const { hash } = useLocation();
  const linked = HELP_TOPICS.find((topic) => topic.id === hash.slice(1))?.id;
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([linked ?? HELP_TOPICS[0]!.id]));
  const found = searchHelp(query);

  // A link such as /help#plan opens that guide and moves focus to it. The shell focuses the page
  // heading one frame after a route change, so this waits one frame more.
  useEffect(() => {
    if (!linked) return;
    setOpen((current) => new Set(current).add(linked));
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => document.getElementById(linked)?.querySelector('summary')?.focus());
    });
    return () => cancelAnimationFrame(frame);
  }, [linked]);

  const toggle = (id: string, shown: boolean) => setOpen((current) => {
    if (current.has(id) === shown) return current;
    const next = new Set(current);
    if (shown) next.add(id); else next.delete(id);
    return next;
  });

  return (
    <div className="sh-page help-page">
      <div className="sh-page-head"><h1 tabIndex={-1}>Help</h1></div>
      <div className="pp-field">
        <label className="pp-label" htmlFor="help-search">Search help</label>
        <input id="help-search" className="pp-input" type="search" maxLength={100} value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      <p className="help-count" role="status">{query.trim() && `${found.length} ${found.length === 1 ? 'guide' : 'guides'} found.`}</p>
      {found.length > 0
        ? <div className="help-topics">{found.map((topic) => <Topic key={topic.id} topic={topic} open={open.has(topic.id)} onToggle={(shown) => toggle(topic.id, shown)} />)}</div>
        : <p>Try a shorter word, such as “plan” or “time”.</p>}
      <section className="sh-card" aria-labelledby="help-contact">
        <h2 id="help-contact">Support and feedback</h2>
        <p>Contacting support and sending feedback from the app are not available yet.</p>
        <div className="sh-actions">
          <button type="button" className="pp-btn" disabled>Contact support</button>
          <button type="button" className="pp-btn" disabled>Send feedback</button>
        </div>
      </section>
    </div>
  );
}
