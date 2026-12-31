import { DownOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, ConfigProvider, Dropdown, Skeleton, theme, Tooltip } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';

import { paths } from '../../app/paths';
import { CODE_FONT_STACK } from '../../app/theme';
import { usePanel } from '../../data/store';
import type { Compose, ComposeVariable, Environment } from '../../data/types';
import { EffectiveEnvModal } from '../EffectiveEnvModal';
import { noServiceReason, type FileServices } from '../bindings-view';
import { useVariableDialogs } from '../useVariableDialogs';
import { alsoSetIn, mergedVariables } from '../variables-view';
import { SheetHead } from './SheetHead';
import { VariableActions, VariableTable } from './VariableTable';

/**
 * What every Service of this Compose gets: the Compose's own variables, which
 * can be changed here, and the Environment's, which cannot. A key set in both
 * has one row, the Compose's, because that is the value a deploy writes.
 */
export function EveryServiceVariables({
  compose,
  environment,
  environmentError,
  environmentLoaded,
  loadError,
  onChanged,
  onError,
  onReloadEnvironment,
  services,
  variables,
}: {
  compose: Compose;
  environment: Environment;
  /** Why the Environment's variables could not be loaded. */
  environmentError?: string;
  /** Whether `environment.variables` is its real list; it is empty until then. */
  environmentLoaded: boolean;
  /** Why this Compose's own list could not be loaded. */
  loadError?: string;
  /** Called after a write, to refetch the list. */
  onChanged(): void;
  onError(reason: unknown): void;
  onReloadEnvironment(): void;
  /** The Services of the saved file. */
  services: FileServices;
  /** This Compose's own variables; `undefined` while they load. */
  variables?: ComposeVariable[];
}) {
  const { deleteComposeVariable, isPending, replaceComposeVariables, saveComposeVariable } = usePanel();
  const { token } = theme.useToken();
  const [effectiveFor, setEffectiveFor] = useState<string>();
  const { add, dialogs, edit, paste } = useVariableDialogs({
    noun: 'variables of this Compose',
    onReplace: async (rows, mode) => {
      try {
        await replaceComposeVariables(compose.id, rows, mode);
      } finally {
        // A replace that failed partway still wrote some rows: show what the server has.
        onChanged();
      }
    },
    onSave: async (values, id) => {
      await saveComposeVariable(compose.id, values, id);
      onChanged();
    },
    replacing: isPending(`bulk-compose-variables:${compose.id}`),
    saving: isPending(`save-compose-variable:${compose.id}`),
    variables: variables ?? [],
  });

  const rows = useMemo(
    () => mergedVariables(variables ?? [], environment.variables).map((row) => ({ ...row, ...(row.own ?? row.environment)! })),
    [environment.variables, variables],
  );
  const shared = rows.some((row) => row.environment !== undefined);
  // Without the Compose's own list, the Environment's values may not be the ones a deploy writes.
  // Without the Environment's, the Compose's own are still right, but they may not be all.
  const loading = (variables === undefined && loadError === undefined) || (!environmentLoaded && environmentError === undefined);
  const listed = !loading && variables !== undefined;
  // `undefined`, not `false`: the User's role may still disable the buttons.
  const blocked = variables ? undefined : true;
  const noService = noServiceReason(services);

  return (
    <Card className="rp-settings" styles={{ body: { padding: 0 } }} variant="outlined">
      <SheetHead
        actions={
          <>
            {/* Reading is for every role. */}
            <ConfigProvider componentDisabled={false}>
              <Tooltip title={noService}>
                <span style={{ display: 'inline-flex' }}>
                  <Dropdown
                    disabled={noService !== undefined}
                    menu={{ items: services.names.map((service) => ({ key: service, label: service })), onClick: ({ key }) => setEffectiveFor(key) }}
                    trigger={['click']}
                  >
                    <Button icon={<DownOutlined />} iconPlacement="end" type="text">
                      What a Service gets
                    </Button>
                  </Dropdown>
                </span>
              </Tooltip>
            </ConfigProvider>
            <Button disabled={blocked} onClick={paste} type="text">
              Paste .env
            </Button>
            <Button disabled={blocked} icon={<PlusOutlined />} onClick={add}>
              Add variable
            </Button>
          </>
        }
        note={listed && environmentLoaded ? `${rows.length} variable${rows.length === 1 ? '' : 's'}` : undefined}
        title="For every Service"
      />
      {loadError !== undefined && (
        <ConfigProvider componentDisabled={false}>
          <Alert
            action={
              <Button onClick={onChanged} size="small">
                Try again
              </Button>
            }
            banner
            title={`The variables of this Compose could not be loaded: ${loadError}`}
            type="error"
          />
        </ConfigProvider>
      )}
      {environmentError !== undefined && (
        <ConfigProvider componentDisabled={false}>
          <Alert
            action={
              <Button onClick={onReloadEnvironment} size="small">
                Try again
              </Button>
            }
            banner
            title={`The variables of ${environment.name} could not be loaded: ${environmentError}`}
            type="error"
          />
        </ConfigProvider>
      )}
      {loading && (
        <div className="rp-sheet-line">
          <Skeleton active paragraph={{ rows: 3 }} title={false} />
        </div>
      )}
      {listed && environmentLoaded && rows.length === 0 && (
        <div className="rp-sheet-line" style={{ color: token.colorTextSecondary }}>
          None yet. Add a value every Service here can use, such as a database address or a log level.
        </div>
      )}
      {listed && rows.length > 0 && (
        <>
          <VariableTable
            actions={(row) =>
              row.own && (
                <VariableActions
                  deleteNote={
                    row.environment
                      ? `The value from ${environment.name} applies again on the next deploy.`
                      : environmentLoaded
                        ? 'Every Service loses it on the next deploy.'
                        : `On the next deploy, every Service gets the value from ${environment.name}, or none.`
                  }
                  deleting={isPending(`delete-compose-variable:${row.own.id}`)}
                  onDelete={async () => {
                    await deleteComposeVariable(compose.id, row.own!.id);
                    onChanged();
                  }}
                  onEdit={() => edit(row.own!)}
                  onError={onError}
                  variableKey={row.key}
                />
              )
            }
            label="Variables for every Service"
            rowId={(row) => (row.own ? `own:${row.own.id}` : `environment:${row.id}`)}
            rows={rows}
            setIn={(row) => {
              if (!row.own) return <span style={{ color: token.colorTextSecondary }}>{environment.name}</span>;
              const also = alsoSetIn(row, environment.name);
              return (
                <>
                  This Compose{also && <span style={{ color: token.colorTextSecondary, overflowWrap: 'anywhere' }}>{` (${also})`}</span>}
                </>
              );
            }}
          />
          <div className="rp-sheet-line" style={{ color: token.colorTextSecondary, fontSize: 13 }}>
            Use a value in the file as <span style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{`\${${rows[0].key}}`}</span>.
            {shared && (
              <>
                {` Values from ${environment.name} are shared with its other Composes. `}
                <Link to={paths.environment(environment.projectId, environment.id, 'variables')}>Change them in the Project</Link>
              </>
            )}
          </div>
        </>
      )}
      {dialogs}
      <ConfigProvider componentDisabled={false}>
        <EffectiveEnvModal composeId={compose.id} environment={environment.name} onClose={() => setEffectiveFor(undefined)} service={effectiveFor} />
      </ConfigProvider>
    </Card>
  );
}
