import { Segmented, Skeleton, Typography } from 'antd';

import { CODE_FONT_STACK } from '../../../app/theme';
import { readableAlias } from '../../../data/compose-simple/alias';
import { readReach, writeReach, type Reach } from '../../../data/compose-simple/reach';
import { offDomainsNote, reachView } from '../../../data/compose-simple/reach-view';
import type { Domain } from '../../../data/types';
import { domainAddress, domainUrl } from '../../../pages/domains-view';
import { ReadOnlyNote, SettingRow, TextButton } from '../../compose/SettingRow';
import type { SectionProps } from '../types';

export const REACH_LABEL: Record<Reach, string> = {
  compose: 'This Compose',
  others: 'Other Composes',
  internet: 'The internet',
};

const LABEL = 'Who can reach it';

/** The Domains of the Compose, which decide this row together with the file. */
export type DomainsState = 'failed' | 'loading' | 'ready';

export function ReachSection({
  apply,
  doc,
  domains,
  domainsState = 'ready',
  names,
  onOpenDomains,
  onOpenYaml,
  onReloadDomains,
  service,
}: Pick<SectionProps, 'apply' | 'doc' | 'onOpenYaml' | 'service'> & {
  /** Every Domain of this Service, also the ones that are off. */
  domains: Domain[];
  /** Until the Domains are known, nothing here may change; while they load, no answer shows. */
  domainsState?: DomainsState;
  names: { compose: string; environment: string; project: string };
  onOpenDomains(): void;
  onReloadDomains?(): void;
}) {
  // A Domain alone can open the Service to the internet, so the file's answer could be wrong.
  if (domainsState === 'loading') {
    return (
      <SettingRow label={LABEL} note={<span role="status">Loading its Domains…</span>}>
        <Skeleton.Input active />
      </SettingRow>
    );
  }
  const enabled = domains.filter((domain) => domain.enabled);
  const reach = readReach(doc, service, new Set(enabled.length > 0 ? [service] : []));
  if (reach.kind === 'readOnly') {
    return (
      <SettingRow label={LABEL}>
        <ReadOnlyNote at={{ key: 'networks', service }} onOpenYaml={onOpenYaml} reason={reach.reason} />
      </SettingRow>
    );
  }
  const view = reachView(reach.value, domains);
  const alias = readableAlias({ ...names, service });

  const aliasLine = alias.ok ? (
    <div>
      Other Composes call it{' '}
      <Typography.Text copyable={{ tooltips: ['Copy the name', 'Copied'] }} style={{ color: 'inherit', fontFamily: CODE_FONT_STACK, fontSize: 12 }}>
        {alias.alias}
      </Typography.Text>
    </div>
  ) : (
    <div>{`No readable name for other Composes: ${alias.problem}`}</div>
  );

  return (
    <SettingRow
      label={LABEL}
      note={
        <>
          {view.value === 'compose' && (
            <>
              The other Services here call it <span style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{service}</span>
            </>
          )}
          {enabled.map((domain) => (
            <div key={domain.id}>
              <a href={domainUrl(domain)} rel="noreferrer" target="_blank">
                {domain.path === '/' ? domain.host : domainAddress(domain)}
              </a>{' '}
              {`goes to port ${domain.port}. `}
              <TextButton onClick={onOpenDomains}>Change in Domains</TextButton>
            </div>
          ))}
          {view.offOnly && (
            <div>
              {`${offDomainsNote(view.offOnly)} `}
              <TextButton onClick={onOpenDomains}>Open Domains</TextButton>
            </div>
          )}
          {view.value !== 'compose' && aliasLine}
          {domainsState === 'failed' && (
            <div>
              Its Domains could not be read, and they decide this too. {onReloadDomains && <TextButton onClick={onReloadDomains}>Try again</TextButton>}
            </div>
          )}
        </>
      }
    >
      <div className="rp-setting-switch">
        <Segmented<Reach>
          aria-label={LABEL}
          disabled={domainsState !== 'ready'}
          name={`reach-${service}`}
          onChange={(next) => {
            if (next === 'internet') {
              if (enabled.length === 0) onOpenDomains();
              return;
            }
            apply((d) => writeReach(d, service, next));
          }}
          options={(['compose', 'others', 'internet'] as const).map((value) => ({
            disabled: view.disabled[value] !== undefined,
            label: REACH_LABEL[value],
            tooltip: view.disabled[value],
            value,
          }))}
          value={view.value}
        />
      </div>
    </SettingRow>
  );
}
