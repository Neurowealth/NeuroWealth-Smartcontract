import 'dotenv/config';
import express from 'express';
import { startEventListener, stopEventListener, server, pool } from './eventListener';
import { closePool } from './db';
import { evaluateYield } from './yieldComparison';
import { runRebalanceCycle } from './userStrategies';
import healthRouter, { configureHealthChecks } from './health';
import logger from './logger';
import { initializeTracing } from './tracing';
import { submitAutoCompoundTx, submitRebalanceTx } from './sorobanTx';
import { createDecisionId, PostgresRebalanceOperationRepository } from './rebalanceOperations';
import { resolveExecutionMode } from './executionMode';
import { RollupScheduler } from './dataRollup';
import { WithdrawalKeeperScheduler } from './withdrawalKeeper';
import { Keypair } from '@stellar/stellar-sdk';

import { ipRateLimiter, userRateLimiter } from './rateLimiter';

// Initialize OpenTelemetry tracing
initializeTracing();

const app = express();
const PORT = parseInt(process.env.PORT || '3001', 10);

app.use(express.json({ limit: '100kb' }));
app.use(ipRateLimiter);
app.use(userRateLimiter);
app.use(healthRouter);

let decisionInterval: ReturnType<typeof setInterval> | null = null;
const rollupScheduler = new RollupScheduler(pool);
let withdrawalKeeper: WithdrawalKeeperScheduler | null = null;

/**
 * Invokes the vault contract's `auto_compound(min_out)` function to harvest
 * accrued yield and immediately reinvest it in the same protocol, maximizing
 * compound growth without user intervention.
 *
 * @param minOut - Minimum amount of yield that must be compounded; reverts if
 *                 the available yield is below this threshold.
 */
async function autoCompound(minOut: number = 0, mode: 'live' | 'dry-run'): Promise<void> {
  const vaultAddress = process.env.VAULT_ADDRESS || process.env.VAULT_CONTRACT_ID;
  if (!vaultAddress) {
    throw new Error("VAULT_ADDRESS environment variable is not set");
  }

  logger.info({ vaultAddress, minOut }, 'Auto-compounding yield');

  await submitAutoCompoundTx(minOut, mode);
}

function startDecisionLoop(executionMode: 'live' | 'dry-run') {
  logger.info('Initializing hourly decision loop');

  decisionInterval = setInterval(async () => {
    try {
      logger.info('Running hourly yield evaluation');
      if (!process.env.DATABASE_URL) {
        logger.warn('DATABASE_URL is not set; cannot load user strategies, skipping hourly evaluation');
        return;
      }

      // Each user's strategy comes from users.strategy_preference and the
      // current position from the latest rebalances row (#749).
      const cycle = await runRebalanceCycle(pool, evaluateYield);
      const { usersEvaluated, decisions } = cycle;
      const rebalanceNeeded = [...decisions.values()].some((d) => d.shouldRebalance);
      const cycleSnapshot = {
        currentAllocation: cycle.currentAllocation,
        strategySnapshot: cycle.strategySnapshot,
        decisions: [...decisions.entries()].sort(([a], [b]) => a.localeCompare(b)),
      };
      const decisionId = createDecisionId(
        'hourly-rebalance',
        new Date().toISOString().slice(0, 13),
        cycleSnapshot,
      );
      logger.info(
        { usersEvaluated, strategies: Object.fromEntries(decisions) },
        'Hourly yield evaluation complete',
      );

      if (usersEvaluated > 0 && !rebalanceNeeded) {
        logger.info('Hourly check: Yield is optimal; no action needed');
        // Yield is already in the best protocol; compound it for maximum growth
        await autoCompound(0, executionMode);
      } else if (usersEvaluated > 0 && rebalanceNeeded) {
        logger.info('Hourly check: Rebalance needed');
        const currentAllocation = cycle.currentAllocation;
        
        // Batch rebalances: iterate through decisions and trigger rebalance for target protocols.
        // Since it's a single vault, we just pick the first valid target protocol to rebalance to.
        const decisionToRebalance = [...decisions.values()].find((d) => d.shouldRebalance && d.targetProtocol);
        
        if (decisionToRebalance?.targetProtocol) {
          logger.info({ targetProtocol: decisionToRebalance.targetProtocol }, 'Submitting batch rebalance transaction');
          await submitRebalanceTx(decisionToRebalance.targetProtocol, decisionToRebalance.targetApy ?? currentAllocation.apy, {
            mode: executionMode,
            decisionId,
            snapshot: cycleSnapshot,
          });
        }
      }
    } catch (error) {
      logger.error({ error: error instanceof Error ? error.message : error }, 'Decision loop error');
    }
  }, 60 * 60 * 1000);
}

let isShuttingDown = false;

export async function gracefulShutdown(
  signal: string,
  serverInstance?: import('http').Server,
  options = { timeoutMs: 10000, exitProcess: true }
): Promise<void> {
  if (isShuttingDown) {
    logger.warn(`${signal} received while shutdown already in progress; ignoring duplicate signal`);
    return;
  }
  isShuttingDown = true;
  logger.info(`${signal} received, initiating graceful shutdown`);

  // Force exit safeguard timer
  let forceTimer: NodeJS.Timeout | null = null;
  if (options.exitProcess) {
    forceTimer = setTimeout(() => {
      logger.fatal('Graceful shutdown timed out; forcing process exit');
      process.exit(1);
    }, options.timeoutMs);
    forceTimer.unref();
  }

  // 1. Stop hourly decision loop
  if (decisionInterval) {
    clearInterval(decisionInterval);
    decisionInterval = null;
    logger.info('Decision loop stopped');
  }

  // 2. Stop withdrawal queue keeper
  if (withdrawalKeeper) {
    withdrawalKeeper.stop();
    withdrawalKeeper = null;
    logger.info('Withdrawal keeper stopped');
  }

  // 3. Stop accepting incoming HTTP connections and drain in-flight requests
  if (serverInstance) {
    await new Promise<void>((resolve) => {
      const drainTimeoutMs = Math.max(1, Math.floor(options.timeoutMs * 0.9));
      const drainTimer = setTimeout(() => {
        logger.warn('HTTP server drain timed out; closing remaining connections');
        serverInstance.closeAllConnections();
        resolve();
      }, drainTimeoutMs);

      serverInstance.close((err) => {
        clearTimeout(drainTimer);
        if (err) {
          logger.warn({ error: err.message }, 'Error closing HTTP server');
        } else {
          logger.info('HTTP server closed');
        }
        resolve();
      });
    });
  }

  // 4. Gracefully stop event listener and await completion of in-flight polls
  try {
    await stopEventListener();
  } catch (err) {
    logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Error stopping event listener');
  }

  // 5. Drain and close PostgreSQL connection pool
  try {
    await closePool();
  } catch (err) {
    logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Error closing database pool');
  }

  if (forceTimer) clearTimeout(forceTimer);
  logger.info('Graceful shutdown completed successfully');

  if (options.exitProcess) {
    process.exit(0);
  }
}

async function main() {
  const executionMode = resolveExecutionMode();
  logger.info('Starting NeuroWealth AI Agent');

  configureHealthChecks(pool, server);
  await startEventListener();
  startDecisionLoop(executionMode);

  if (process.env.DATABASE_URL) {
    rollupScheduler.start();
  } else {
    logger.warn('DATABASE_URL is not set; nightly rollup/cleanup job disabled');
  }

  // Sweep rebalance operations orphaned by deadlines that fired while the DB
  // transaction was still in flight (#1120): a `prepared` row would otherwise
  // never advance.
  const STALE_OPERATION_AGE_MS = Number.parseInt(
    process.env.AGENT_STALE_OPERATION_AGE_MS || String(24 * 60 * 60 * 1000),
    10,
  );
  const STALE_OPERATION_SWEEP_MS = 30 * 60 * 1000;
  const sweepStaleOperations = async (): Promise<void> => {
    try {
      const repository = new PostgresRebalanceOperationRepository(pool);
      const swept = await repository.sweepStale({ olderThanMs: STALE_OPERATION_AGE_MS });
      if (swept > 0) logger.info({ swept }, 'Swept stale rebalance operations');
    } catch (error) {
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        'Stale rebalance operation sweep failed',
      );
    }
  };
  void sweepStaleOperations();
  setInterval(() => { void sweepStaleOperations(); }, STALE_OPERATION_SWEEP_MS).unref?.();

  // Initialize withdrawal queue keeper if vault contract and agent key are configured
  const vaultContractId = process.env.VAULT_CONTRACT_ID;
  const agentSecretKey = process.env.SOROBAN_SECRET_KEY;
  if (vaultContractId && agentSecretKey) {
    try {
      const agentKeypair = Keypair.fromSecret(agentSecretKey);
      withdrawalKeeper = new WithdrawalKeeperScheduler(vaultContractId, agentKeypair);
      withdrawalKeeper.start();
      logger.info('Withdrawal queue keeper started');
    } catch (error) {
      logger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to initialize withdrawal keeper');
    }
  } else {
    logger.warn('VAULT_CONTRACT_ID or SOROBAN_SECRET_KEY not set; withdrawal queue keeper disabled');
  }

  const serverInstance = app.listen(PORT, () => {
    logger.info({ port: PORT }, 'Agent HTTP server listening');
  });

  process.on('SIGTERM', () => {
    gracefulShutdown('SIGTERM', serverInstance).catch((err) => {
      logger.fatal({ error: err instanceof Error ? err.message : String(err) }, 'Shutdown error');
      process.exit(1);
    });
  });
  process.on('SIGINT', () => {
    gracefulShutdown('SIGINT', serverInstance).catch((err) => {
      logger.fatal({ error: err instanceof Error ? err.message : String(err) }, 'Shutdown error');
      process.exit(1);
    });
  });
}

if (require.main === module) {
  main().catch((err) => {
    logger.fatal({ error: err.message }, 'Startup failed');
    process.exit(1);
  });
}