import { EXAMPLES, type Example } from '../../core/examples';

export function ExamplesPanel({ onLoad }: { onLoad: (example: Example) => void }) {
  return (
    <div className="examples">
      <ul className="item-list">
        {EXAMPLES.map((example) => (
          <li key={example.id} className="item">
            <button type="button" className="item-open" onClick={() => onLoad(example)}>
              <span className="item-title">{example.title}</span>
              <span className="item-meta">{example.description}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="fine-print">
        More in the <a href="https://strudel.cc/workshop/getting-started/" target="_blank" rel="noreferrer">Strudel workshop</a>{' '}
        and the <a href="https://strudel.cc/learn/" target="_blank" rel="noreferrer">reference</a>.
      </p>
    </div>
  );
}
