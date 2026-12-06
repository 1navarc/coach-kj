#!/bin/bash
# Creates the Firebase project (first run only) and deploys Coach KJ Tennis Pro.
# Usage: cd ~/coach-kj && ./setup.sh            (uses project id coachkj-tennis)
#        cd ~/coach-kj && ./setup.sh my-other-id
set -e
cd "$(dirname "$0")"
PROJECT="${1:-coachkj-tennis}"
command -v firebase >/dev/null || { echo "Firebase CLI not found. Install it with: npm i -g firebase-tools"; exit 1; }

if grep -q "projectId: ''" public/js/firebase-config.js; then
  if firebase projects:list --json | grep -q "\"projectId\": \"$PROJECT\""; then
    echo "== Using existing Firebase project $PROJECT"
  else
    echo "== Creating Firebase project $PROJECT"
    firebase projects:create "$PROJECT" --display-name "Coach KJ Tennis Pro"
  fi
  if ! firebase apps:list WEB --project "$PROJECT" --json | grep -q '"appId"'; then
    echo "== Creating the web app"
    firebase apps:create WEB "Coach KJ site" --project "$PROJECT"
  fi
  APP_ID=$(firebase apps:list WEB --project "$PROJECT" --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["result"][0]["appId"])')
  firebase apps:sdkconfig WEB "$APP_ID" --project "$PROJECT" --json > /tmp/coachkj-sdk.json
  python3 - <<'PY'
import json, re
d = json.load(open('/tmp/coachkj-sdk.json'))['result']
cfg = d.get('sdkConfig')
if not cfg:
    txt = d['fileContents']
    cfg = json.loads(txt[txt.index('{'):txt.rindex('}') + 1])
keys = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId']
body = ',\n'.join(f"  {k}: '{cfg.get(k, '')}'" for k in keys)
open('public/js/firebase-config.js', 'w').write(
    "// Firebase web config for Coach KJ Tennis Pro (safe to be public).\nexport const firebaseConfig = {\n" + body + "\n};\n")
print('Wrote public/js/firebase-config.js')
PY
  echo "== Creating the Firestore database (us-west1)"
  firebase firestore:databases:create "(default)" --location us-west1 --project "$PROJECT" || echo "(database already exists, continuing)"
  printf '{\n  "projects": { "default": "%s" }\n}\n' "$PROJECT" > .firebaserc
fi

PROJECT=$(python3 -c "import re;print(re.search(r\"projectId: '([^']+)'\", open('public/js/firebase-config.js').read()).group(1))")
echo "== Deploying rules and site to $PROJECT"
firebase deploy --only firestore:rules,hosting --project "$PROJECT"
echo
echo "Done. Site: https://$PROJECT.web.app"
echo "If coach sign-in isn't on yet, turn on Google here:"
echo "  https://console.firebase.google.com/project/$PROJECT/authentication/providers"
