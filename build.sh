#!/bin/sh
cd "$(dirname "$0")"
npx esbuild src/main.js --bundle --format=esm --splitting --outdir=assets --minify --target=es2020 '--entry-names=[name]' '--chunk-names=chunk-[hash]' '--define:process.env.NODE_ENV="production"' --platform=browser
