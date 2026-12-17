set -e
mkdir -p /work && cp -r /src/. /work/
echo "tree: git archive of 8d1a2734fe0b4d697fe42596ae481b775742d396 (apps/mobile, docs/design/tokens.json)"
cd /work/apps/mobile
node -v; npm -v
npm ci --no-fund --no-audit > /out/container-install.log 2>&1
echo "== verify-native-build (iOS + Android) =="
node scripts/verify-native-build.mjs
echo "== verified-link prebuild check with a synthetic domain =="
PLAN_PAL_LINK_DOMAIN=links.example.test npx expo prebuild --clean --no-install --platform all > /out/container-prebuild-links.log 2>&1
echo "android autoVerify filter:"; grep -c 'android:autoVerify="true"' android/app/src/main/AndroidManifest.xml
grep -o 'android:host="links.example.test"[^/]*android:path="[^"]*"\|android:path="[^"]*"' android/app/src/main/AndroidManifest.xml | sort -u
echo "ios entitlements:"; grep -h -A3 "associated-domains" ios/*/*.entitlements | grep -o "applinks:[a-z.]*"
echo "android backup rules for secure store:"; grep -o 'fullBackupContent="[^"]*"\|dataExtractionRules="[^"]*"' android/app/src/main/AndroidManifest.xml | sort -u
rm -rf android ios
