#!/bin/bash
set -eu
cd "$(dirname "$0")/../.."
exec node platform/deploy/pilot.mjs --demo
