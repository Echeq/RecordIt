#!/bin/sh
set -eu

if ! cmp /workspace/package-lock.json /app/package-lock.json; then
  echo "Dependency lock changed; rebuild the development image first." >&2
  exit 1
fi

check_dir=$(mktemp -d /tmp/recordit-check.XXXXXX)
cp -a /workspace/src /workspace/scripts /workspace/.opencode "$check_dir/"
cp /workspace/*.json /workspace/app.config.ts /workspace/babel.config.js \
  /workspace/metro.config.js /workspace/eslint.config.js /workspace/jest.config.js "$check_dir/"
if [ -d /workspace/public ]; then
  cp -a /workspace/public "$check_dir/"
fi
ln -s /app/node_modules "$check_dir/node_modules"
cd "$check_dir"

npm run typecheck
npm run lint
npm test
npm run server:test
npm run server:build
npm run export:check
