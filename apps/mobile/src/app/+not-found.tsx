import { Redirect } from 'expo-router';

/** A link with no screen, such as the `tarry://pair?code=…` QR code of an older PC app: `/` picks where to be. */
export default function NotFound() {
  return <Redirect href="/" />;
}
