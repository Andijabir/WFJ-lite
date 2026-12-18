import InstallerLanding from '@/components/InstallerLanding';
import { readAllBundleFiles } from '@/lib/rust-bundle';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const bundleFiles = readAllBundleFiles();
  const configuredUrl = process.env.APP_URL?.trim();
  const initialOrigin =
    configuredUrl && configuredUrl !== 'MY_APP_URL'
      ? configuredUrl.replace(/\/+$/, '')
      : 'http://localhost:3000';

  return <InstallerLanding bundleFiles={bundleFiles} initialOrigin={initialOrigin} />;
}
