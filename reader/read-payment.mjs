// Shows the payments inside one Zcash TEST transaction, using a view-only key that you paste.
// The key stays in this window: it is not shown, not saved and not sent to anyone.
import { fetchPayment } from './server.mjs';
import { incomingKeys, openReceived, openSent, outgoingKeys, readPayment, readViewingKey } from './zcash.mjs';

const id = process.argv[2] ?? '';
if (!/^[0-9a-f]{64}$/.test(id)) stop('Give the 64-character transaction ID after the program name.');

function stop(message) {
  console.log(`\n${message}\n`);
  process.exit(1);
}

function askKey() {
  process.stdout.write(
    '\nPaste the VIEWING KEY of the test wallet and press Enter.\nIt stays invisible while you paste. That is normal.\n> ',
  );
  return new Promise((resolve) => {
    const input = process.stdin;
    let typed = '';
    if (input.isTTY) input.setRawMode(true);
    input.setEncoding('utf8');
    const finish = () => {
      if (input.isTTY) input.setRawMode(false);
      input.pause();
      console.log('');
      // Some windows add invisible signs around pasted text.
      const key = typed
        .replace(/\x1b\[20[01]~/g, '')
        .replace(/[\x00-\x1f\x7f]/g, '')
        .trim();
      console.log(key ? `Received ${key.length} characters.` : 'Nothing was pasted.');
      resolve(key);
    };
    input.on('end', finish);
    input.on('data', (d) => {
      if (d.includes('\u0003')) stop('Stopped.');
      const end = d.search(/[\r\n]/);
      typed += end < 0 ? d : d.slice(0, end);
      if (end >= 0) {
        input.removeAllListeners('data');
        input.removeAllListeners('end');
        finish();
      }
    });
  });
}

const zec = (zatoshi) => `${zatoshi / 100_000_000n}.${String(zatoshi % 100_000_000n).padStart(8, '0')}`;

try {
  const answer = await fetchPayment(id);
  if (!answer) stop('The Zcash test network does not know this transaction.');
  const payment = readPayment(answer.bytes);
  console.log(`Payment found. Private parts inside: ${payment.actions.length}`);
  const pasted = await askKey();
  if (!pasted) stop('Copy the viewing key in the wallet, run the command again and paste it.');
  if (/\s/.test(pasted))
    stop('That looks like secret words, not a viewing key. I did not use it. Never paste secret words anywhere.');
  if (/^uview1/.test(pasted))
    stop('This key is for REAL money. Switch the wallet to Testnet Mode and use the test key.');
  if (!pasted.startsWith('uviewtest1'))
    stop('A test viewing key starts with uviewtest1. This one does not, so I did not use it.');
  const { fvk } = readViewingKey(pasted);
  const [sentKey, sentInside] = outgoingKeys(fvk);
  const [receivedKey, changeKey] = incomingKeys(fvk);
  const found = { sent: 0, change: 0, received: 0 };
  const show = (kind, title, { zatoshi, memo }) => {
    found[kind]++;
    console.log(`\n${title}: ${zec(zatoshi)} test ZEC${kind === 'change' ? '' : `\nMemo: ${memo || '(empty)'}`}`);
  };
  for (const action of payment.actions) {
    const sent = openSent(sentKey, action);
    const change = openReceived(changeKey, action) ?? openSent(sentInside, action);
    const received = openReceived(receivedKey, action);
    if (sent) show('sent', 'SENT', sent);
    if (change) show('change', 'Own money that came back as change', change);
    if (received) show('received', 'RECEIVED', received);
  }
  if (found.sent) console.log('\nIT WORKS: this account paid, and the key opened the payment.\n');
  else if (found.change)
    console.log('\nThis account paid, but the wallet did not leave a copy that the payer can open.\n');
  else if (found.received)
    console.log('\nThis account RECEIVED the payment. Use the viewing key of the account that paid.\n');
  else
    console.log(
      '\nThe key is fine, but this account did not pay or receive this payment. Try another account of the wallet.\n',
    );
} catch (error) {
  stop(error.message);
}
