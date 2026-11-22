// Writes the OWASP ZAP Automation Framework plan for the DAST scan (docker/security/dast.sh).
//
//   node docker/security/zap-plan.mjs <state.json> <plan.yaml>
//
// The plan (JSON, which is valid YAML):
//   - two contexts: the website (http://frontend:3000) and the API (http://backend:4000)
//   - a replacer that adds the seeded Super Admin's session cookie and an allowed Origin to
//     every API request, so the scan gets past sign-in and the CSRF check and reaches the
//     handlers (a non-browser attacker can send any Origin; CSRF protects browsers only)
//   - a requestor job that calls EVERY API route once with a sample body: there is no
//     OpenAPI description to import, and an API cannot be found by crawling
//   - a spider over the website, a passive scan of all traffic, then an active scan of
//     the API and of the website, and the reports (HTML, JSON, Markdown)
// POST /auth/logout is never sent: it would end the session the scan is using.
import { readFileSync, writeFileSync } from 'node:fs';

const [stateFile, planFile] = process.argv.slice(2);
if (!stateFile || !planFile) {
  console.error('Usage: node docker/security/zap-plan.mjs <state.json> <plan.yaml>');
  process.exit(2);
}
const s = JSON.parse(readFileSync(stateFile, 'utf8'));
const API = 'http://backend:4000/api/v1';
const WEB = 'http://frontend:3000';
const NONE = '0123456789abcdef01234567'; // a well-formed id that matches nothing
const TOKEN = 'a'.repeat(64);
const PASS = 'Dast-Scan-Pass-2026!x';

// [method, path, body?] -- every route in Backend/src/routes, ids from the seeded data.
const routes = [
  ['GET', '/works?q=' + encodeURIComponent(s.searchTerm) + '&page=1&pageSize=20&sort=newest'],
  ['GET', '/works/fiscal-years'],
  ['GET', `/works/${s.workId}`],
  ['GET', `/works/${s.workId}/tor/0`],
  ['GET', '/tags?facet=category&search=soft'],
  ['GET', '/gov-sites'],
  ['GET', `/gov-sites/${s.siteId}`],
  ['POST', '/auth/register', { name: 'DAST Scanner', email: 'dast-new@dast.test', password: PASS, confirmPassword: PASS, type: 'individual' }],
  ['POST', '/auth/verify-email', { token: TOKEN }],
  ['POST', '/auth/login', { email: 'nobody@dast.test', password: 'Wrong-Password-1' }],
  ['POST', '/auth/mfa/verify', { code: '123456' }],
  ['POST', '/auth/forgot-password', { email: 'nobody@dast.test' }],
  ['POST', '/auth/reset-password', { token: TOKEN, password: PASS, confirmPassword: PASS }],
  ['GET', '/auth/me'],
  ['POST', '/account/unsubscribe', { token: TOKEN }],
  ['GET', '/account/profile'],
  ['PATCH', '/account/profile', { name: 'DAST Super Admin', phone: '0812345678' }],
  ['GET', '/account/session'],
  ['GET', '/account/sessions'],
  ['POST', `/account/sessions/${NONE}/revoke`, {}],
  ['POST', '/account/sessions/revoke-others', { password: 'Wrong-Password-1' }],
  ['POST', '/account/change-password', { currentPassword: 'Wrong-Password-1', newPassword: PASS, confirmPassword: PASS }],
  ['GET', '/account/notification-settings'],
  ['PATCH', '/account/notification-settings', { emailNotificationsEnabled: false, notificationFrequency: 'daily' }],
  ['GET', '/account/mfa'],
  ['POST', '/account/mfa/setup', { password: 'Wrong-Password-1' }],
  ['POST', '/account/mfa/enable', { code: '123456' }],
  ['POST', '/account/mfa/disable', { password: 'Wrong-Password-1', code: '123456' }],
  ['POST', '/account/mfa/recovery-codes', { password: 'Wrong-Password-1', code: '123456' }],
  ['GET', '/follows/tags'],
  ['POST', `/follows/tags/${s.tagId}`, {}],
  ['PATCH', `/follows/tags/${s.tagId}/pause`, { paused: true }],
  ['GET', `/follows/tags/${s.tagId}/followers`],
  ['DELETE', `/follows/tags/${s.tagId}`],
  ['GET', '/notifications?page=1'],
  ['PATCH', `/notifications/${NONE}/read`, {}],
  ['POST', '/notifications/read-all', {}],
  ['GET', '/admin/dashboard'],
  ['GET', '/admin/accounts?q=perf&status=active&page=1&pageSize=20'],
  ['POST', '/admin/accounts', { name: 'DAST Vendor', email: 'dast-vendor@dast.test', type: 'individual' }],
  ['GET', `/admin/accounts/${s.vendorId}`],
  ['PATCH', `/admin/accounts/${s.vendorId}`, { name: 'Renamed Vendor', phone: '0812345678' }],
  ['PATCH', `/admin/accounts/${s.vendorId}/suspend`, {}],
  ['PATCH', `/admin/accounts/${s.vendorId}/reactivate`, {}],
  ['POST', `/admin/accounts/${s.vendorId}/sign-out`, {}],
  ['POST', `/admin/accounts/${s.vendorId}/password-link`, {}],
  ['POST', `/admin/accounts/${s.vendorId}/mfa-reset`, { reason: 'Identity checked by phone call', identityCheck: 'phone' }],
  ['DELETE', `/admin/accounts/${NONE}`],
  ['GET', '/admin/audit-log?q=account&page=1'],
  ['GET', '/admin/audit-log/filters'],
  ['GET', `/admin/audit-log/${NONE}`],
  ['GET', '/admin/data-go-th/search?q=test'],
  ['GET', '/admin/data-go-th/packages/test-package'],
  ['GET', '/admin/data-go-th/datastore/test-resource'],
  ['GET', '/admin/gov-sites'],
  ['POST', '/admin/gov-sites', { id: 'dast-site', name: 'DAST Site', nameEn: 'DAST Site', deptId: '1234567', enabled: false, source: 'egp', announceTypes: ['D0'] }],
  ['PATCH', `/admin/gov-sites/${s.siteId}`, { nameEn: 'Renamed Site', enabled: true }],
  ['POST', `/admin/gov-sites/${s.siteId}/poll`, {}],
  ['GET', '/admin/gov-sites/dept-id-suggestions?q=' + encodeURIComponent('กรม') + '&limit=5'],
  ['POST', '/admin/gov-sites/poll-all', {}],
  ['POST', '/admin/gov-sites/verify-dept-id', { deptId: '0806' }],
  ['GET', `/admin/ingestion/jobs/${NONE}`],
  ['GET', '/admin/ingestion/runs?page=1&pageSize=20'],
  ['GET', `/admin/ingestion/runs/${NONE}`],
  ['GET', '/admin/ingestion/settings'],
  ['PATCH', '/admin/ingestion/settings', { scheduleEnabled: true, intervalHours: 24 }],
  ['GET', '/admin/ingestion/status'],
  ['GET', '/admin/staff?q=admin&page=1'],
  ['POST', '/admin/staff', { name: 'DAST Admin', email: 'dast-admin@dast.test', permissions: ['poll:manage'] }],
  ['GET', `/admin/staff/${s.adminId}`],
  ['PATCH', `/admin/staff/${s.adminId}`, { name: 'Renamed Admin', permissions: ['tag:manage'] }],
  ['PATCH', `/admin/staff/${s.adminId}/suspend`, {}],
  ['PATCH', `/admin/staff/${s.adminId}/reactivate`, {}],
  ['POST', `/admin/staff/${s.adminId}/sign-out`, {}],
  ['POST', `/admin/staff/${s.adminId}/password-link`, {}],
  ['POST', `/admin/staff/${s.adminId}/mfa-reset`, { reason: 'Identity checked in person', identityCheck: 'in-person' }],
  ['DELETE', `/admin/staff/${NONE}`],
  ['GET', '/admin/tags?facet=category&search=soft'],
  ['POST', '/admin/tags', { name: 'DAST tag', facet: 'keyword' }],
  ['PATCH', `/admin/tags/${s.tagId}`, { name: 'Renamed tag' }],
  ['PATCH', `/admin/tags/${s.tagId}/ingestion-filter`, { value: true }],
  ['PATCH', `/admin/tags/${s.tagId}/retire`, {}],
  ['PATCH', `/admin/tags/${s.tagId}/reactivate`, {}],
  ['POST', '/admin/tags/check-duplicates', { name: 'software', facet: 'keyword' }],
  ['GET', '/admin/works?q=test&visibility=visible&page=1'],
  ['GET', `/admin/works/${s.workId}`],
  ['PUT', `/admin/works/${s.workId}/tags`, { tagIds: [s.tagId] }]
];

const requests = [
  { url: 'http://backend:4000/health', method: 'GET' },
  ...routes.map(([method, path, body]) => ({
    url: API + path,
    method,
    ...(body !== undefined ? { headers: ['Content-Type: application/json'], data: JSON.stringify(body) } : {})
  }))
];

const report = (template, file) => ({
  type: 'report',
  parameters: { template, reportDir: '/zap/wrk/out', reportFile: file, reportTitle: 'B2G Vendor -- OWASP ZAP DAST scan' },
  risks: ['high', 'medium', 'low', 'info'],
  confidences: ['high', 'medium', 'low', 'confirmed']
});

const plan = {
  env: {
    contexts: [
      { name: 'b2g-website', urls: [WEB], includePaths: [`${WEB}.*`] },
      {
        name: 'b2g-api',
        urls: ['http://backend:4000'],
        includePaths: ['http://backend:4000.*'],
        excludePaths: ['http://backend:4000/api/v1/auth/logout.*']
      }
    ],
    parameters: { failOnError: true, failOnWarning: false, progressToStdout: true }
  },
  jobs: [
    { type: 'passiveScan-config', parameters: { maxAlertsPerRule: 10, scanOnlyInScope: true } },
    {
      type: 'replacer',
      parameters: { deleteAllRules: true },
      rules: [
        { description: 'Super Admin session', url: 'http://backend:4000.*', matchType: 'req_header', matchString: 'Cookie', matchRegex: false, replacementString: s.cookie },
        { description: 'Allowed Origin', url: 'http://backend:4000.*', matchType: 'req_header', matchString: 'Origin', matchRegex: false, replacementString: WEB }
      ]
    },
    { type: 'requestor', requests },
    { type: 'spider', parameters: { context: 'b2g-website', maxDuration: 3, maxChildren: 30 } },
    { type: 'passiveScan-wait', parameters: { maxDuration: 10 } },
    { type: 'activeScan', parameters: { context: 'b2g-api', maxRuleDurationInMins: 3, maxScanDurationInMins: 35, threadPerHost: 4 } },
    { type: 'activeScan', parameters: { context: 'b2g-website', maxRuleDurationInMins: 2, maxScanDurationInMins: 15, threadPerHost: 4 } },
    { type: 'passiveScan-wait', parameters: { maxDuration: 5 } },
    report('traditional-html', 'zap-report.html'),
    report('traditional-json', 'zap-report.json'),
    report('traditional-md', 'zap-report.md')
  ]
};

writeFileSync(planFile, JSON.stringify(plan, null, 2));
console.log(`ZAP plan: ${requests.length} API requests, website ${WEB} -> ${planFile}`);
