import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { FixturePlan, FixtureRunResult } from '../../lib/fixtures';
import { estimatePlan, generateFixtures } from '../../lib/fixtures';
import { returnToFileTools } from '../../lib/modeSwitch';
import { Segmented } from '../../components/ui/controls';
import { Icon } from '../../components/ui/Icon';
import { defaultFixturePlan, type FixturePreset } from './presets';
import { FixtureLibrary } from './FixtureLibrary';
import { FixtureConfig } from './FixtureConfig';
import { FixtureResults } from './FixtureResults';

type Tab = 'library' | 'config' | 'results';

/** Presets are shared constants; a plan in flight must be its own object. */
function clonePlan(plan: FixturePlan): FixturePlan {
  return {
    ...plan,
    templates: [...plan.templates],
    extensions: [...plan.extensions],
    patterns: [...plan.patterns],
    mimes: [...plan.mimes],
    sizes: plan.sizes.map((spec) => ({ ...spec })),
    archive: { ...plan.archive },
  };
}

/**
 * The Fixture Workbench: library (left), matrix configuration (centre),
 * preview & manifest (right) — one grid on wide screens, three tabs below the
 * 980px stacking breakpoint. The estimate is memoised on the plan so the
 * cross-product preview updates as chips are toggled, while bytes are only
 * ever built on Generate.
 */
export function FixtureWorkbench() {
  const navigate = useNavigate();
  const [plan, setPlan] = useState<FixturePlan>(() => defaultFixturePlan());
  const [activePresetId, setActivePresetId] = useState<string | null>('baseline');
  const [run, setRun] = useState<FixtureRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [tab, setTab] = useState<Tab>('config');

  const estimate = useMemo(() => {
    try {
      return estimatePlan(plan);
    } catch {
      return null;
    }
  }, [plan]);

  function applyPreset(preset: FixturePreset) {
    setPlan(clonePlan(preset.plan));
    setActivePresetId(preset.id);
    setError(null);
    setTab('config');
  }

  function patchPlan(patch: Partial<FixturePlan>) {
    setPlan((current) => ({ ...current, ...patch }));
    setActivePresetId(null);
  }

  async function generate() {
    setGenerating(true);
    setError(null);
    // Let the button's busy state paint before the synchronous build runs.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      const result = await generateFixtures(plan);
      setRun(result);
      setTab('results');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setGenerating(false);
    }
  }

  return (
    <div className="fx">
      <div className="fx-topbar">
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={() => returnToFileTools(navigate)}
        >
          <Icon name="arrow-left" size={14} /> Back to File Tools
        </button>

        {/* No role="tablist" here: Segmented already renders role="group"
            with its own label, and a tablist that contains no role="tab"
            children promises assistive tech a structure that isn't there. */}
        <div className="fx-topbar__tabs">
          <Segmented
            label="Workbench pane"
            value={tab}
            onChange={(value) => setTab(value as Tab)}
            options={[
              { value: 'library', label: 'Library' },
              { value: 'config', label: 'Configure' },
              { value: 'results', label: 'Results' },
            ]}
          />
        </div>

        <span className="badge badge--accent fx-topbar__badge">
          <i className="dot" aria-hidden="true" />
          Authorized testing · Local only
        </span>
      </div>

      <div className="fx-grid">
        <div className={`fx-slot fx-slot--library${tab === 'library' ? ' is-tab-active' : ''}`}>
          <FixtureLibrary activePresetId={activePresetId} onApply={applyPreset} />
        </div>
        <div className={`fx-slot fx-slot--config${tab === 'config' ? ' is-tab-active' : ''}`}>
          <FixtureConfig
            plan={plan}
            onChange={patchPlan}
            estimate={estimate}
            error={error}
            generating={generating}
            onGenerate={generate}
          />
        </div>
        <div className={`fx-slot fx-slot--results${tab === 'results' ? ' is-tab-active' : ''}`}>
          <FixtureResults run={run} plan={plan} onClear={() => setRun(null)} />
        </div>
      </div>
    </div>
  );
}
