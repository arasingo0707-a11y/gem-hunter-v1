#!/bin/sh
# Keep the original key setup command working.
exec sh "$(dirname "$0")/upgrade-v114.sh" --key
