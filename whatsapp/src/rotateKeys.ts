/**
 * CLI: re-wrap every custodial wallet secret under the current KEK (#944).
 *
 *   npm run rotate-keys -- --dry-run   # verify all rows, write nothing
 *   npm run rotate-keys                # rotate
 *
 * See "Key rotation runbook" in docs/WHATSAPP_BOT.md.
 */
import './bootstrapEnv';
import { rotateWalletKeys } from './keyRotation';
import { createLogger } from './logger';

const logger = createLogger('rotate-keys');

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const result = await rotateWalletKeys({ dryRun });

  logger.info(
    {
      dryRun,
      targetVersion: result.targetVersion,
      rotated: result.rotated,
      skipped: result.skipped,
      failed: result.failed,
    },
    `${dryRun ? '[dry-run] ' : ''}key rotation finished for version "${result.targetVersion}"`
  );
  if (result.failed > 0) {
    logger.error('Some rows could not be re-wrapped; make sure every old key is listed in ENCRYPTION_KEY_RETIRED.');
    process.exitCode = 1;
  } else if (result.skipped > 0) {
    logger.warn('Some rows changed during the run; run the command again to finish.');
  }
}

main().then(
  () => process.exit(),
  (error: unknown) => {
    logger.error(
      { err: error instanceof Error ? error.message : String(error) },
      'Key rotation aborted'
    );
    process.exit(1);
  }
);
