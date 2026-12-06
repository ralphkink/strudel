import { COMMANDS, formatShortcut } from '../../core/commands';

export function HelpPanel({ showShortcuts }: { showShortcuts: boolean }) {
  return (
    <div className="help">
      <section>
        <h3>Getting started</h3>
        <ol>
          <li>Press <strong>Play</strong> to hear the pattern. Audio starts after your first tap or key press.</li>
          <li>Change the code and press <strong>Play</strong> again. The music updates without stopping.</li>
          <li>Press <strong>Stop</strong> to stop.</li>
          <li>Use <strong>Save</strong> to keep the code as a snippet, a work or a setup.</li>
        </ol>
        <p>
          Learn the pattern language in the{' '}
          <a href="https://strudel.cc/workshop/getting-started/" target="_blank" rel="noreferrer">
            Strudel workshop
          </a>
          .
        </p>
      </section>

      <section>
        <h3>Function documentation</h3>
        <p>
          Put the cursor on a function name, then press the <strong>Docs</strong> button (ⓘ) in the edit bar
          {showShortcuts ? (
            <>
              , press <kbd>Ctrl</kbd>+<kbd>Space</kbd>, or hold <kbd>Ctrl</kbd> while pointing at the name
            </>
          ) : null}
          .
        </p>
      </section>

      <section>
        <h3>Actions</h3>
        <table className="shortcuts">
          <thead>
            <tr>
              <th scope="col">Action</th>
              <th scope="col">Touch</th>
              {showShortcuts && <th scope="col">Keyboard</th>}
            </tr>
          </thead>
          <tbody>
            {COMMANDS.filter((command) => command.touch).map((command) => (
              <tr key={command.id}>
                <td>{command.title}</td>
                <td>{command.touch}</td>
                {showShortcuts && (
                  <td>
                    {command.keys?.map((key) => (
                      <kbd key={key}>{formatShortcut(key)}</kbd>
                    ))}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="fine-print">Long-press any icon button to see its name.</p>
      </section>

      <section>
        <h3>About</h3>
        <p>
          Strudel Studio is built on <a href="https://strudel.cc" target="_blank" rel="noreferrer">Strudel</a> by the Strudel
          contributors and is free software under the{' '}
          <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
            GNU AGPL v3
          </a>
          . <a href="https://github.com/ralphkink/strudel" target="_blank" rel="noreferrer">Source code</a> ·{' '}
          <a href="/impressum.html">Impressum</a> · <a href="/datenschutz.html">Privacy</a>
        </p>
        <p className="fine-print">Version {__APP_COMMIT__.slice(0, 7)}</p>
      </section>
    </div>
  );
}
