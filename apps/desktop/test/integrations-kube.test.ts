import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  age,
  applyArgs,
  contextName,
  deleteArgs,
  describeArgs,
  formatContexts,
  formatGet,
  getArgs,
  kube,
  logsArgs,
  manifestArgs,
  podStatus,
  rolloutArgs,
  scaleArgs,
  scopeArgs,
} from '../src/main/integrations/kube.js';
import type { IntegrationCtx } from '../src/main/integrations/types.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const ROOT = resolve('/proj');
const ctx: IntegrationCtx = { root: ROOT, creds: () => null };

// Trimmed `kubectl get pods -A -o json`.
const PODS = JSON.stringify({
  apiVersion: 'v1',
  kind: 'List',
  items: [
    {
      metadata: {
        name: 'web-7d9f-abc',
        namespace: 'shop',
        creationTimestamp: '2026-11-27T12:00:00Z',
      },
      spec: { nodeName: 'node-1', containers: [{ name: 'web' }, { name: 'sidecar' }] },
      status: {
        phase: 'Running',
        containerStatuses: [
          { name: 'web', ready: true, restartCount: 0, state: { running: {} } },
          {
            name: 'sidecar',
            ready: false,
            restartCount: 7,
            state: { waiting: { reason: 'CrashLoopBackOff' } },
          },
        ],
      },
    },
    {
      metadata: {
        name: 'db-0',
        namespace: 'data',
        creationTimestamp: '2026-11-29T11:15:00Z',
        deletionTimestamp: '2026-11-29T11:59:00Z',
      },
      spec: { containers: [{ name: 'pg' }] },
      status: {
        phase: 'Running',
        containerStatuses: [{ ready: true, restartCount: 1, state: { running: {} } }],
      },
    },
  ],
});

const SECRETS = JSON.stringify({
  kind: 'List',
  items: [
    {
      metadata: { name: 'db-creds', namespace: 'shop', creationTimestamp: '2026-11-01T00:00:00Z' },
      type: 'Opaque',
      data: {
        DATABASE_URL: 'cG9zdGdyZXM6Ly91c2VyOnN1cGVyc2VjcmV0QGRi',
        // zinarix-ignore: valor falso de la prueba
        PASSWORD: 'c3VwZXJzZWNyZXQ=',
      },
    },
  ],
});

describe('kube validation', () => {
  it('scope flags use the = form and refuse option-like names', () => {
    expect(scopeArgs({ context: 'gke_p_us-east1_prod', namespace: 'shop' })).toEqual([
      '--context=gke_p_us-east1_prod',
      '--namespace=shop',
    ]);
    expect(scopeArgs({ all_namespaces: true, namespace: 'x' })).toEqual(['--all-namespaces']);
    expect(contextName('arn:aws:eks:us-east-1:123456789012:cluster/demo')).toBeTruthy();
    expect(contextName('admin@kind')).toBeTruthy();
    expect(() => scopeArgs({ context: '--kubeconfig=/tmp/x' })).toThrow();
    expect(() => scopeArgs({ namespace: '-n' })).toThrow();
    expect(() => scopeArgs({ namespace: 'Shop' })).toThrow();
    expect(() => getArgs({ kind: 'pods', name: '-o' })).toThrow();
    expect(() => getArgs({ kind: 'clusterroles' })).toThrow();
    expect(() => getArgs({ kind: 'pods', selector: '-l x' })).toThrow();
    expect(() => logsArgs({ pod: '--all-containers' })).toThrow();
    expect(() => logsArgs({ pod: 'web', since: '1d; rm' })).toThrow();
  });

  it('builds get / describe / logs vectors', () => {
    expect(getArgs({ kind: 'pvc', namespace: 'data', selector: 'app=pg' })).toEqual([
      'get',
      'persistentvolumeclaims',
      '--selector=app=pg',
      '--namespace=data',
      '-o',
      'json',
      '--request-timeout=30s',
    ]);
    expect(getArgs({ kind: 'nodes', namespace: 'x', context: 'kind-kind' })).toEqual([
      'get',
      'nodes',
      '--context=kind-kind',
      '-o',
      'json',
      '--request-timeout=30s',
    ]);
    expect(getArgs({ kind: 'pods', name: 'web-1', all_namespaces: true })).not.toContain(
      '--all-namespaces',
    );
    expect(describeArgs({ kind: 'deployments', name: 'web', namespace: 'shop' })).toEqual([
      'describe',
      'deployments',
      'web',
      '--namespace=shop',
      '--request-timeout=30s',
    ]);
    expect(
      logsArgs({ pod: 'deploy/web', container: 'app', tail: 50, previous: true, since: '10m' }),
    ).toEqual([
      'logs',
      'deploy/web',
      '--container=app',
      '--tail=50',
      '--previous',
      '--since=10m',
      '--timestamps',
      '--request-timeout=60s',
    ]);
  });

  it('builds change vectors', () => {
    expect(scaleArgs({ name: 'web', replicas: 3, namespace: 'shop' })).toEqual([
      'scale',
      'deployment/web',
      '--replicas=3',
      '--namespace=shop',
    ]);
    expect(() => scaleArgs({ name: 'web', replicas: -1 })).toThrow();
    expect(() => scaleArgs({ name: 'web', replicas: 1.5 })).toThrow();
    expect(() => scaleArgs({ kind: 'daemonset', name: 'web', replicas: 1 })).toThrow();
    expect(rolloutArgs({ action: 'undo', name: 'web', to_revision: 4 })).toEqual([
      'rollout',
      'undo',
      'deployment/web',
      '--to-revision=4',
    ]);
    expect(rolloutArgs({ action: 'status', kind: 'statefulset', name: 'db' })).toEqual([
      'rollout',
      'status',
      'statefulset/db',
      '--timeout=60s',
    ]);
    expect(deleteArgs({ kind: 'pvc', name: 'data-db-0' })).toEqual([
      'delete',
      'persistentvolumeclaim',
      'data-db-0',
      '--wait=false',
    ]);
    expect(() => deleteArgs({ kind: 'namespace', name: 'shop' })).toThrow();
    expect(() => deleteArgs({ kind: 'nodes', name: 'n1' })).toThrow();
  });

  it('manifests stay inside the project; kustomization folders use -k', () => {
    const dirs = new Set([resolve(ROOT, 'k8s'), resolve(ROOT, 'overlay')]);
    const files = new Set([
      resolve(ROOT, 'k8s'),
      resolve(ROOT, 'overlay'),
      resolve(ROOT, 'overlay', 'kustomization.yaml'),
      resolve(ROOT, 'app.yaml'),
      resolve(ROOT, 'notes.txt'),
    ]);
    const isDir = (p: string) => dirs.has(p);
    const exists = (p: string) => files.has(p);
    expect(manifestArgs(ROOT, 'k8s', isDir, exists)).toEqual([
      '-f',
      resolve(ROOT, 'k8s'),
      '--recursive',
    ]);
    expect(manifestArgs(ROOT, 'overlay', isDir, exists)).toEqual(['-k', resolve(ROOT, 'overlay')]);
    expect(applyArgs({ path: 'app.yaml', namespace: 'shop' }, ROOT, isDir, exists)).toEqual([
      'apply',
      '-f',
      resolve(ROOT, 'app.yaml'),
      '--namespace=shop',
    ]);
    expect(() => manifestArgs(ROOT, '../other/app.yaml', isDir, () => true)).toThrow(
      /dentro del proyecto/,
    );
    expect(() => manifestArgs(ROOT, 'notes.txt', isDir, exists)).toThrow(/yaml/);
    expect(() => manifestArgs(ROOT, 'missing.yaml', isDir, exists)).toThrow(/No existe/);
    expect(() => manifestArgs(undefined, 'app.yaml', isDir, exists)).toThrow();
  });
});

describe('kube output', () => {
  it('ages like kubectl', () => {
    expect(age('2026-11-29T11:59:30Z', NOW)).toBe('30s');
    expect(age('2026-11-29T11:15:00Z', NOW)).toBe('45m');
    expect(age('2026-11-29T07:00:00Z', NOW)).toBe('5h');
    expect(age('2026-11-26T12:00:00Z', NOW)).toBe('3d');
    expect(age(undefined, NOW)).toBe('?');
  });

  it('formats pods with status, ready, restarts and namespace', () => {
    const { text, count } = formatGet(PODS, 'pods', NOW);
    expect(count).toBe(2);
    expect(text).toContain(
      'shop/web-7d9f-abc · 1/2 listos · CrashLoopBackOff · 7 reinicios · 2d · nodo node-1',
    );
    expect(text).toContain('data/db-0 · 1/1 listos · Terminating · 1 reinicios · 45m');
    expect(podStatus({ status: { phase: 'Pending' } })).toBe('Pending');
    expect(podStatus({ status: { reason: 'Evicted', phase: 'Failed' } })).toBe('Evicted');
  });

  it('never prints secret values', () => {
    const { text } = formatGet(SECRETS, 'secrets', NOW);
    expect(text).toContain('db-creds · Opaque · 2 claves: DATABASE_URL, PASSWORD');
    expect(text).not.toContain('c3VwZXJzZWNyZXQ');
    expect(text).not.toContain('cG9zdGdyZXM');
    expect(() => formatGet('error: ' + SECRETS.slice(5), 'secrets', NOW)).toThrow(/JSON/);
    try {
      formatGet('{bad ' + SECRETS, 'secrets', NOW);
    } catch (e) {
      expect((e as Error).message).not.toContain('c3VwZXJzZWNyZXQ');
    }
  });

  it('formats deployments, services, nodes, events', () => {
    const dep = JSON.stringify({
      kind: 'Deployment',
      metadata: { name: 'web', creationTimestamp: '2026-11-29T10:00:00Z' },
      spec: {
        replicas: 3,
        template: { spec: { containers: [{ image: 'ghcr.io/acme/web:1.4' }] } },
      },
      status: { readyReplicas: 2, updatedReplicas: 3, availableReplicas: 2 },
    });
    expect(formatGet(dep, 'deployments', NOW).text).toBe(
      'web · 2/3 listos · 3 actualizados · 2 disponibles · 2h · ghcr.io/acme/web:1.4',
    );
    const svc = JSON.stringify({
      kind: 'List',
      items: [
        {
          metadata: { name: 'web', creationTimestamp: '2026-11-29T10:00:00Z' },
          spec: {
            type: 'LoadBalancer',
            clusterIP: '10.0.0.5',
            ports: [{ port: 80, nodePort: 30080, protocol: 'TCP' }],
          },
          status: { loadBalancer: { ingress: [{ ip: '34.1.2.3' }] } },
        },
      ],
    });
    expect(formatGet(svc, 'services', NOW).text).toBe(
      'web · LoadBalancer · 10.0.0.5 · externa 34.1.2.3 · 80:30080/TCP · 2h',
    );
    const nodes = JSON.stringify({
      kind: 'List',
      items: [
        {
          metadata: {
            name: 'n1',
            creationTimestamp: '2026-11-19T12:00:00Z',
            labels: { 'node-role.kubernetes.io/control-plane': '' },
          },
          spec: {},
          status: {
            conditions: [{ type: 'Ready', status: 'True' }],
            nodeInfo: { kubeletVersion: 'v1.31.2' },
          },
        },
      ],
    });
    expect(formatGet(nodes, 'nodes', NOW).text).toBe('n1 · Ready · control-plane · v1.31.2 · 10d');
    const events = JSON.stringify({
      kind: 'List',
      items: [
        {
          metadata: { name: 'b' },
          lastTimestamp: '2026-11-29T11:59:00Z',
          type: 'Warning',
          reason: 'BackOff',
          involvedObject: { kind: 'Pod', name: 'web-1' },
          count: 12,
          message: 'Back-off restarting\nfailed container',
        },
        {
          metadata: { name: 'a' },
          lastTimestamp: '2026-11-29T11:00:00Z',
          type: 'Normal',
          reason: 'Pulled',
          involvedObject: { kind: 'Pod', name: 'web-1' },
          message: 'ok',
        },
      ],
    });
    const ev = formatGet(events, 'events', NOW).text.split('\n');
    expect(ev[0]).toContain('Pulled');
    expect(ev[1]).toBe(
      '60s · Warning · BackOff · pod/web-1 (×12) · Back-off restarting failed container',
    );
  });

  it('lists contexts without credentials', () => {
    const cfg = JSON.stringify({
      'current-context': 'prod',
      contexts: [
        { name: 'prod', context: { cluster: 'gke-prod', user: 'u', namespace: 'shop' } },
        { name: 'kind-kind', context: { cluster: 'kind-kind', user: 'kind' } },
      ],
      users: [{ name: 'u', user: { token: 'SECRET-TOKEN' } }],
    });
    const t = formatContexts(cfg);
    expect(t).toContain('* prod · clúster gke-prod · namespace shop');
    expect(t).toContain('  kind-kind · clúster kind-kind');
    expect(t).toContain('Actual: prod');
    expect(t).not.toContain('SECRET-TOKEN');
  });
});

describe('kube preview', () => {
  it('reads ask nothing; changes are high; use-context is medium', () => {
    expect(kube.preview('k8s_get', { kind: 'pods' }, ctx)).toBeNull();
    expect(kube.preview('k8s_get', { kind: 'pods', namespace: '--x' }, ctx)).toHaveProperty(
      'error',
    );
    expect(kube.preview('k8s_rollout', { action: 'status', name: 'web' }, ctx)).toBeNull();
    const r = kube.preview(
      'k8s_rollout',
      { action: 'restart', name: 'web', context: 'prod-eu' },
      ctx,
    ) as Record<string, unknown>;
    expect(r.risk).toBe('high');
    expect(String(r.warning)).toMatch(/PRODUCCIÓN/);
    expect(r.command).toBe('kubectl rollout restart deployment/web --context=prod-eu');
    const s = kube.preview('k8s_scale', { name: 'web', replicas: 0 }, ctx) as Record<
      string,
      unknown
    >;
    expect(s.risk).toBe('high');
    expect(String(s.warning)).toMatch(/deja de funcionar/);
    const d = kube.preview('k8s_delete', { kind: 'pvc', name: 'data' }, ctx) as Record<
      string,
      unknown
    >;
    expect(d.risk).toBe('high');
    expect(d.allowKey).toBeUndefined();
    expect(String(d.warning)).toMatch(/BORRARÁ.*datos/);
    expect(kube.preview('k8s_delete', { kind: 'namespace', name: 'shop' }, ctx)).toHaveProperty(
      'error',
    );
    const u = kube.preview('k8s_use_context', { context: 'kind-kind' }, ctx) as Record<
      string,
      unknown
    >;
    expect(u.risk).toBe('medium');
    expect(u.allowKey).toBe('k8s:use-context:kind-kind');
    expect(kube.preview('k8s_use_context', { context: '-x' }, ctx)).toHaveProperty('error');
    expect(kube.preview('k8s_apply', { path: '../x.yaml' }, ctx)).toHaveProperty('error');
  });

  it('read-only list and hint', () => {
    expect(kube.readOnly).toEqual([
      'k8s_contexts',
      'k8s_get',
      'k8s_describe',
      'k8s_logs',
      'k8s_diff',
    ]);
    expect(kube.group.id).toBe('kubernetes');
    expect(kube.group.hint!.test('por qué se reinicia el pod')).toBe(true);
  });
});
