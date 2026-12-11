import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePageMeta } from '../hooks/usePageMeta';
import { useStaticRender } from '../seo/static';
import { PAGE_META } from '../seo/pages';
import { Notice } from '../components/ui/controls';
import { Icon } from '../components/ui/Icon';
import { ZeroMark } from '../components/brand/ZeroMark';
import { ACKNOWLEDGEMENT_VERSION, FIXTURE_LIMITS } from '../lib/fixtures';
import { FIXTURES_PATH } from '../lib/modeSwitch';
import { FixtureWorkbench } from '../tools/fixtures/FixtureWorkbench';

/**
 * Pentester Mode: the Authorized Upload Test Fixture Generator.
 *
 * Three states, in the order a visitor meets them:
 *
 *  1. `static`    — what the prerenderer emits and what the client draws on its
 *                   first pass, so hydration matches byte for byte (the same
 *                   pattern `ToolRoute` uses);
 *  2. `gate`      — the authorization acknowledgement, read from local storage
 *                   after mount; until it is granted the workbench does not
 *                   exist in the DOM;
 *  3. `workbench` — the fixture matrix.
 *
 * Nothing here uploads, scans or contacts a target. The badge in the header
 * says so on every visit.
 */

const ACK_KEY = 'zeroupload.fixtures.ack';

type Phase = 'static' | 'gate' | 'workbench';

function readAcknowledgement(): boolean {
  try {
    return localStorage.getItem(ACK_KEY) === ACKNOWLEDGEMENT_VERSION;
  } catch {
    // Private-mode storage that throws: treat as not acknowledged, which is
    // the safe direction — the gate reappears, nothing breaks.
    return false;
  }
}

export function TestFixturesPage() {
  usePageMeta(PAGE_META['/test-fixtures/'], FIXTURES_PATH);
  const isStatic = useStaticRender();
  const [phase, setPhase] = useState<Phase>('static');
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (isStatic) return;
    setPhase(readAcknowledgement() ? 'workbench' : 'gate');
  }, [isStatic]);

  function enter() {
    try {
      localStorage.setItem(ACK_KEY, ACKNOWLEDGEMENT_VERSION);
    } catch {
      /* storage unavailable: the acknowledgement lasts this visit only */
    }
    setPhase('workbench');
  }

  return (
    <main id="main" className="page page--fixtures">
      <header className="fixtures-head">
        <nav className="crumbs" aria-label="Breadcrumb">
          <Link to="/">ZeroUpload</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Upload Test Fixtures</span>
        </nav>

        <div className="fixtures-head__top">
          <span className="tool-head__icon" aria-hidden="true">
            <Icon name="shield" size={19} />
          </span>
          <h1>Upload Test Fixtures</h1>
          <span className="badge badge--accent">
            <i className="dot" aria-hidden="true" />
            Authorized testing · Local only
          </span>
        </div>

        <p className="fixtures-head__intro">
          Generate harmless test files for authorized upload testing — extension labels, MIME
          mismatches, size boundaries, hostile filenames and inert canaries — entirely in your
          browser. Nothing is uploaded, nothing is scanned, nothing contacts a target.
        </p>

        <div className="row row--wrap" style={{ gap: 'var(--s-2)' }}>
          <span className="badge">
            <ZeroMark size={11} /> Generated locally
          </span>
          <span className="badge">Inert markers only</span>
          <span className="badge">No exploits · No scanners</span>
        </div>
      </header>

      {phase === 'static' ? (
        <div className="tool-loading" role="status">
          <strong>This workspace runs in your browser.</strong>
          <span>
            Open this page with JavaScript enabled to generate fixtures — nothing is uploaded
            either way.
          </span>
        </div>
      ) : null}

      {phase === 'gate' ? (
        <section className="fixtures-gate" aria-labelledby="gate-title">
          <Notice tone="accent" title="Authorized testing only">
            This workspace generates harmless files for authorized security testing. Everything runs
            locally in your browser. Nothing is uploaded, nothing is scanned, nothing attacks a
            target — and nothing here is a weapon: no webshells, no reverse shells, no malware, no
            exploit chains.
          </Notice>

          <h2 id="gate-title">Before you enter</h2>
          <ul className="fixtures-gate__list">
            <li>Use these files only on systems you own or are explicitly authorized to test.</li>
            <li>
              Fixtures are inert: canaries, valid bytes and diagnostic markers that reveal nothing
              but their own presence.
            </li>
            <li>
              EICAR (the antivirus test string) is opt-in — antivirus on your own machine may
              quarantine it.
            </li>
            <li>
              Upload acceptance is not execution. Whether a file runs is the target&apos;s behaviour
              to reveal, not this tool&apos;s to guarantee.
            </li>
          </ul>

          <label className="fixtures-gate__confirm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>I confirm I have authorization to test the systems I use these files on.</span>
          </label>

          <div className="row">
            <button
              type="button"
              className="btn btn--accent"
              disabled={!confirmed}
              onClick={enter}
            >
              <Icon name="shield" size={15} />
              Enter fixture workbench
            </button>
            <Link to="/tools/" className="btn btn--secondary">
              Back to File Tools
            </Link>
          </div>
        </section>
      ) : null}

      {phase === 'workbench' ? <FixtureWorkbench /> : null}

      <section className="fixtures-notes" aria-labelledby="fixtures-limits">
        <h2 id="fixtures-limits">What this workspace will not do</h2>
        <ul>
          <li>It never uploads anything, anywhere — generation is local and so are the downloads.</li>
          <li>
            It produces no webshells, reverse shells, credential access, persistence, privilege
            escalation, obfuscation or live malware — the safety lint refuses any buffer that
            contains such patterns.
          </li>
          <li>
            It does not scan, probe or attack targets. Testing is manual: you upload the fixture
            yourself, on a system you are authorized to test.
          </li>
          <li>
            Archive fixtures are hard-capped: {FIXTURE_LIMITS.archive.maxEntries} entries,{' '}
            {FIXTURE_LIMITS.maxBytesPerFile / (1024 * 1024)} MB expanded, nesting depth{' '}
            {FIXTURE_LIMITS.archive.maxDepth}, ratio {FIXTURE_LIMITS.archive.maxRatio}:1.
          </li>
        </ul>

        <h2>Run caps</h2>
        <ul>
          <li>
            {FIXTURE_LIMITS.maxFilesPerRun} files per run, {FIXTURE_LIMITS.maxBytesPerFile / (1024 * 1024)}{' '}
            MB per file, {FIXTURE_LIMITS.maxTotalBytes / (1024 * 1024)} MB per run — refused before
            allocation, never silently truncated.
          </li>
          <li>
            Every generated buffer passes a banned-pattern scan before it reaches you; the test
            suite runs the whole catalogue through it.
          </li>
        </ul>
      </section>
    </main>
  );
}
