import type { Document } from 'yaml';

import type { SourceLoadState } from '../../data/source-view';
import type { ComposeSource, Domain } from '../../data/types';
import { EnvironmentSection } from './sections/EnvironmentSection';
import { HealthSection } from './sections/HealthSection';
import { MoreSection } from './sections/MoreSection';
import { ReachSection, type DomainsState } from './sections/ReachSection';
import { LimitsSection, StoppingSection } from './sections/ResourcesSection';
import { RestartSection } from './sections/RestartSection';
import { RunsSection } from './sections/RunsSection';
import { StorageSection } from './sections/StorageSection';
import type { SectionProps } from './types';

/** One Service's settings, a row each. Every row reads and writes the draft's own keys. */
export function ServiceForm({
  active,
  composeId,
  dirty,
  domains,
  domainsState,
  health,
  inSavedFile,
  names,
  onConnectSource,
  onOpenDomains,
  onOpenVariables,
  onReloadDomains,
  onShowSnippets,
  savedAt,
  source,
  sourceState,
  zeroDowntime,
  ...base
}: SectionProps & {
  doc: Document.Parsed;
  active: boolean;
  composeId: number;
  dirty: boolean;
  /** This Service's Domains, on or off. */
  domains: Domain[];
  domainsState: DomainsState;
  /** What its last health check said, or null. */
  health: string | null;
  inSavedFile: boolean;
  names: { compose: string; environment: string; project: string };
  onConnectSource(): void;
  onOpenDomains(): void;
  onOpenVariables(): void;
  onReloadDomains(): void;
  onShowSnippets(): void;
  savedAt: string;
  source: ComposeSource | null;
  sourceState: SourceLoadState;
  zeroDowntime: boolean;
}) {
  return (
    <div className="rp-settings">
      <RunsSection {...base} onConnectSource={onConnectSource} onShowSnippets={onShowSnippets} source={source} sourceState={sourceState} />
      <ReachSection {...base} domains={domains} domainsState={domainsState} names={names} onOpenDomains={onOpenDomains} onReloadDomains={onReloadDomains} />
      <EnvironmentSection
        active={active}
        composeId={composeId}
        dirty={dirty}
        doc={base.doc}
        environment={names.environment}
        inSavedFile={inSavedFile}
        onOpenVariables={onOpenVariables}
        onOpenYaml={base.onOpenYaml}
        savedAt={savedAt}
        service={base.service}
      />
      <StorageSection {...base} />
      <HealthSection {...base} health={health} zeroDowntimeOn={zeroDowntime} />
      <LimitsSection {...base} />
      <RestartSection {...base} />
      <StoppingSection {...base} />
      <MoreSection {...base} />
    </div>
  );
}
