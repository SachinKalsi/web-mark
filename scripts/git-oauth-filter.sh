#!/bin/sh
# Keeps your Google OAuth client ID out of git while leaving it in your working copy.
#   clean  (runs on `git add`):      oauth2.client_id → placeholder
#   smudge (runs on checkout/pull):  placeholder → your ID from `git config webmark.oauthClientId`
# One-time setup per clone: see README → "Keeping your client ID out of git".
# The filter runs a copy at .git/oauth-filter.sh, so checking out commits without this file still works.
PLACEHOLDER='YOUR_CLIENT_ID.apps.googleusercontent.com'
case "$1" in
  clean)
    sed -E 's/("client_id"[[:space:]]*:[[:space:]]*")[^"]*"/\1'"$PLACEHOLDER"'"/'
    ;;
  smudge)
    id=$(git config --get webmark.oauthClientId)
    if [ -n "$id" ]; then sed "s/$PLACEHOLDER/$id/"; else cat; fi
    ;;
  *)
    cat
    ;;
esac
