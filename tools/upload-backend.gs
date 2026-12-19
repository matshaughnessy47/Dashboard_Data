/**
 * Upload backend for the Yellowstone Lake netting dashboard (Google Apps Script web app).
 *
 * Receives parsed Excel rows from the dashboard's About tab and commits them to this repo as
 *   uploads/<id>.json      (the rows)
 *   uploads/index.json     (manifest read by the dashboard)
 *
 * SETUP (one time)
 * 1. Go to script.google.com > New project, paste this whole file, save.
 * 2. Project Settings > Script properties, add:
 *      GITHUB_TOKEN     fine-grained personal access token for matshaughnessy47/Dashboard_Data
 *                       with "Contents: Read and write" permission only
 *      UPLOAD_PASSWORD  the password people must enter to upload or remove data
 * 3. Deploy > New deployment > type "Web app"
 *      Execute as: Me      Who has access: Anyone
 *    Copy the web app URL (ends in /exec).
 * 4. In index.html set   const UPLOAD_URL = '<that URL>';   then commit and push.
 *
 * After changing this script, use Deploy > Manage deployments > edit > New version.
 */
const OWNER = 'matshaughnessy47';
const REPO = 'Dashboard_Data';
const BRANCH = 'main';
const ALLOWED_TARGETS = ['modern', 'combined', 'micro'];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const props = PropertiesService.getScriptProperties();
    if (!req.password || req.password !== props.getProperty('UPLOAD_PASSWORD')) {
      Utilities.sleep(1500);
      return out({ ok: false, error: 'Incorrect password.' });
    }
    if (req.action === 'upload') return out(upload(req));
    if (req.action === 'delete') return out(remove(req));
    return out({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    return out({ ok: false, error: 'Server error: ' + err.message });
  }
}

function doGet() {
  return out({ ok: true, service: 'netting dashboard upload backend' });
}

function out(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function upload(req) {
  if (!Array.isArray(req.rows) || !req.rows.length) return { ok: false, error: 'No rows received.' };
  const targets = (req.targets || []).filter(function (t) { return ALLOWED_TARGETS.indexOf(t) >= 0; });
  if (!targets.length) return { ok: false, error: 'No valid dataset selected.' };
  const stamp = Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd-HHmmss');
  const slug = String(req.name || 'upload').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40);
  const id = stamp + '-' + slug;
  const file = id + '.json';
  const entry = {
    id: id,
    name: String(req.name || file),
    file: file,
    targets: targets,
    years: req.years || [],
    uploaded: new Date().toISOString(),
    count: req.rows.length
  };
  putFile('uploads/' + file, JSON.stringify(req.rows), 'Add uploaded data: ' + entry.name);
  const man = getManifest();
  man.list.push(entry);
  putFile('uploads/index.json', JSON.stringify(man.list, null, 1), 'Update upload manifest', man.sha);
  return { ok: true, entry: entry };
}

function remove(req) {
  const man = getManifest();
  const entry = man.list.filter(function (x) { return x.id === req.id; })[0];
  if (!entry) return { ok: false, error: 'File not found in the manifest.' };
  const list = man.list.filter(function (x) { return x.id !== req.id; });
  putFile('uploads/index.json', JSON.stringify(list, null, 1), 'Remove upload: ' + entry.name, man.sha);
  const f = api('get', 'uploads/' + entry.file);
  if (f.code === 200) {
    api('delete', 'uploads/' + entry.file, { message: 'Delete uploaded data: ' + entry.name, sha: JSON.parse(f.body).sha, branch: BRANCH });
  }
  return { ok: true };
}

function getManifest() {
  const r = api('get', 'uploads/index.json');
  if (r.code === 404) return { list: [], sha: null };
  if (r.code !== 200) throw new Error('GitHub read failed (' + r.code + ')');
  const j = JSON.parse(r.body);
  const text = Utilities.newBlob(Utilities.base64Decode(j.content.replace(/\n/g, ''))).getDataAsString();
  return { list: JSON.parse(text), sha: j.sha };
}

function putFile(path, text, message, sha) {
  const body = {
    message: message,
    content: Utilities.base64Encode(Utilities.newBlob(text).getBytes()),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const r = api('put', path, body);
  if (r.code !== 200 && r.code !== 201) throw new Error('GitHub write failed (' + r.code + '): ' + r.body.slice(0, 200));
}

function api(method, path, body) {
  const token = PropertiesService.getScriptProperties().getProperty('GITHUB_TOKEN');
  let url = 'https://api.github.com/repos/' + OWNER + '/' + REPO + '/contents/' + path;
  if (method === 'get') url += '?ref=' + BRANCH;
  const opts = {
    method: method,
    muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' }
  };
  if (body) { opts.contentType = 'application/json'; opts.payload = JSON.stringify(body); }
  const res = UrlFetchApp.fetch(url, opts);
  return { code: res.getResponseCode(), body: res.getContentText() };
}
