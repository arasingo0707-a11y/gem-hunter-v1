#!/bin/sh
# Compatibility for the existing update command.
exec sh "$(dirname "$0")/upgrade-v111.sh"
