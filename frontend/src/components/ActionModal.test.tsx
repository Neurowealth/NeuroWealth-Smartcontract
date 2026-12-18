import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionModal } from './ActionModal';
import { signWithFreighter, WalletSigningError } from '@/lib/freighter';
import { reportErrorToObservability } from '@/lib/observability';

vi.mock('@/lib/observability', () => ({
  reportErrorToObservability: vi.fn(),
}));

vi.mock('@/lib/freighter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/freighter')>('@/lib/freighter');
  return {
    ...actual,
    signWithFreighter: vi.fn(),
  };
});

const { getAccountMock, prepareTransactionMock, sendTransactionMock, pollTransactionMock } = vi.hoisted(() => ({
  getAccountMock: vi.fn(),
  prepareTransactionMock: vi.fn(),
  sendTransactionMock: vi.fn(),
  pollTransactionMock: vi.fn(),
}));

vi.mock('@stellar/stellar-sdk', () => {
  const preparedTx = { toXDR: () => 'AAAAAgAAAAD...SorobanVaultTx...' };

  class MockTransactionBuilder {
    addOperation() {
      return this;
    }
    setTimeout() {
      return this;
    }
    build() {
      return preparedTx;
    }
    static fromXDR(xdr: string) {
      return { __signedXdr: xdr };
    }
  }

  return {
    rpc: {
      Server: vi.fn().mockImplementation(() => ({
        getAccount: getAccountMock,
        prepareTransaction: prepareTransactionMock,
        sendTransaction: sendTransactionMock,
        pollTransaction: pollTransactionMock,
      })),
    },
    Contract: vi.fn().mockImplementation(() => ({ call: vi.fn() })),
    Address: vi.fn().mockImplementation(() => ({ toScVal: vi.fn() })),
    nativeToScVal: vi.fn(),
    TransactionBuilder: MockTransactionBuilder,
    BASE_FEE: '100',
  };
});

const renderModal = (
  type: 'deposit' | 'withdraw' = 'deposit',
  callbacks: {
    onOptimisticBalanceChange?: (delta: number) => void;
    onTransactionConfirmed?: () => void;
  } = {},
) => render(
  <ActionModal
    isOpen
    onClose={vi.fn()}
    type={type}
    userPublicKey="GUSER"
    balance={250}
    exchangeRate={1.25}
    {...callbacks}
  />,
);

const submit = (amount: string, label = /confirm deposit/i) => {
  fireEvent.change(screen.getByPlaceholderText('0.00'), { target: { value: amount } });
  fireEvent.submit(screen.getByRole('button', { name: label }).closest('form')!);
};

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
};

describe('ActionModal', () => {
  beforeEach(() => {
    vi.mocked(signWithFreighter).mockResolvedValue('signed-xdr');
    getAccountMock.mockResolvedValue({ accountId: () => 'GUSER' });
    prepareTransactionMock.mockResolvedValue({ toXDR: () => 'AAAAAgAAAAD...SorobanVaultTx...' });
    sendTransactionMock.mockResolvedValue({ status: 'PENDING', hash: 'tx-hash-abc123' });
    pollTransactionMock.mockResolvedValue({ status: 'SUCCESS' });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('exposes a labelled dialog, traps focus, closes on Escape, and restores focus', async () => {
    const trigger = document.createElement('button');
    document.body.appendChild(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const { rerender } = render(
      <ActionModal isOpen onClose={onClose} type="deposit" userPublicKey="GUSER" balance={250} exchangeRate={1.25} />,
    );

    const dialog = screen.getByRole('dialog', { name: /deposit usdc/i });
    expect(dialog).toHaveAttribute('aria-describedby', 'transaction-modal-description');
    expect(document.activeElement).toBe(screen.getByLabelText('Amount (USDC)'));
    expect(document.body.firstElementChild).toHaveAttribute('aria-hidden', 'true');

    const closeButton = screen.getByRole('button', { name: 'Close transaction dialog' });
    closeButton.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /max/i }));
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();

    rerender(
      <ActionModal isOpen={false} onClose={onClose} type="deposit" userPublicKey="GUSER" balance={250} exchangeRate={1.25} />,
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(document.body.firstElementChild).not.toHaveAttribute('aria-hidden', 'true');
    trigger.remove();
  });

  it('submits a deposit and renders the success state', async () => {
    renderModal('deposit');

    submit('100');

    expect(screen.getByRole('button', { name: /preparing transaction|signing with freighter/i })).toBeDisabled();

    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(signWithFreighter).toHaveBeenCalledWith('AAAAAgAAAAD...SorobanVaultTx...', expect.any(String));
    expect(screen.getByText(/tx-hash-ab/i)).toBeInTheDocument();
  });

  it('optimistically updates balance, rolls back a failed confirmation, and permits retry', async () => {
    const onOptimisticBalanceChange = vi.fn();
    const onTransactionConfirmed = vi.fn();
    sendTransactionMock
      .mockResolvedValueOnce({ status: 'PENDING', hash: 'tx-hash-failed' })
      .mockResolvedValueOnce({ status: 'PENDING', hash: 'tx-hash-retry' });
    pollTransactionMock
      .mockResolvedValueOnce({ status: 'FAILED' })
      .mockResolvedValueOnce({ status: 'SUCCESS' });

    renderModal('deposit', { onOptimisticBalanceChange, onTransactionConfirmed });
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Transaction failed. Please try again.');
    });
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25]]);
    expect(screen.getByRole('button', { name: /confirm deposit/i })).toBeEnabled();
    expect(onTransactionConfirmed).not.toHaveBeenCalled();

    submit('25');
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25], [25]]);
    expect(onTransactionConfirmed).toHaveBeenCalledOnce();
  });

  it('starts only one preparation flow for rapid repeated submissions', async () => {
    const prepared = deferred<{ toXDR: () => string }>();
    prepareTransactionMock.mockReturnValue(prepared.promise);

    renderModal('deposit');
    submit('100');
    fireEvent.submit(screen.getByRole('button', { name: /preparing transaction/i }).closest('form')!);

    await waitFor(() => expect(prepareTransactionMock).toHaveBeenCalledOnce());
    expect(screen.getByRole('button', { name: /preparing transaction/i })).toBeDisabled();

    prepared.resolve({ toXDR: () => 'AAAAAgAAAAD...SorobanVaultTx...' });
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('keeps a pending submission guarded after closing and reopening the modal', async () => {
    const prepared = deferred<{ toXDR: () => string }>();
    prepareTransactionMock.mockReturnValue(prepared.promise);
    const onClose = vi.fn();
    const props = {
      onClose,
      type: 'deposit' as const,
      userPublicKey: 'GUSER',
      balance: 250,
      exchangeRate: 1.25,
    };
    const { rerender } = render(<ActionModal {...props} isOpen />);

    submit('100');
    await waitFor(() => expect(prepareTransactionMock).toHaveBeenCalledOnce());
    const requestId = screen.getByRole('button', { name: /preparing transaction/i }).getAttribute('data-client-request-id');
    fireEvent.click(screen.getAllByRole('button')[0]);
    expect(onClose).toHaveBeenCalledOnce();

    rerender(<ActionModal {...props} isOpen={false} />);
    rerender(<ActionModal {...props} isOpen />);

    expect(screen.getByRole('button', { name: /preparing transaction/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /preparing transaction/i })).toHaveAttribute('data-client-request-id', requestId);
    fireEvent.submit(screen.getByRole('button', { name: /preparing transaction/i }).closest('form')!);
    await waitFor(() => expect(prepareTransactionMock).toHaveBeenCalledOnce());

    prepared.resolve({ toXDR: () => 'AAAAAgAAAAD...SorobanVaultTx...' });
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('preserves the submitted hash and guard when closing during confirmation', async () => {
    const confirmation = deferred<{ status: string }>();
    pollTransactionMock.mockReturnValue(confirmation.promise);
    const onClose = vi.fn();
    const props = {
      onClose,
      type: 'deposit' as const,
      userPublicKey: 'GUSER',
      balance: 250,
      exchangeRate: 1.25,
    };
    const { rerender } = render(<ActionModal {...props} isOpen />);

    submit('100');
    await waitFor(() => expect(pollTransactionMock).toHaveBeenCalledOnce());
    const requestId = screen.getByRole('button', { name: /confirming transaction/i }).getAttribute('data-client-request-id');

    fireEvent.click(screen.getAllByRole('button')[0]);
    rerender(<ActionModal {...props} isOpen={false} />);
    rerender(<ActionModal {...props} isOpen />);

    expect(screen.getByRole('status')).toHaveTextContent(/tx-hash-ab/i);
    expect(screen.getByRole('button', { name: /confirming transaction/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /confirming transaction/i })).toHaveAttribute('data-client-request-id', requestId);
    fireEvent.submit(screen.getByRole('button', { name: /confirming transaction/i }).closest('form')!);
    expect(prepareTransactionMock).toHaveBeenCalledOnce();

    confirmation.resolve({ status: 'SUCCESS' });
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/tx-hash-ab/i)).toBeInTheDocument();
  });

  it('fills max amount for withdrawals', async () => {
    renderModal('withdraw');

    fireEvent.click(screen.getByRole('button', { name: /max/i }));

    expect(screen.getByPlaceholderText('0.00')).toHaveValue(250);
    expect(screen.getByText('200.0000 NV-SHARES')).toBeInTheDocument();
  });

  it('shows a generic transaction error when an unclassified failure occurs', async () => {
    vi.mocked(signWithFreighter).mockRejectedValue(new Error('boom'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Transaction failed. Please try again.');
    });
    expect(screen.getByRole('button', { name: /confirm deposit/i })).toBeEnabled();
  });

  it('reports unexpected execution failures through observability instead of the console', async () => {
    const rawError = new Error('RPC failure: secret internal detail');
    getAccountMock.mockRejectedValue(rawError);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Transaction failed. Please try again.');
    });
    expect(reportErrorToObservability).toHaveBeenCalledWith(rawError, {
      surface: 'action-modal',
      action: 'deposit',
      submissionStarted: false,
    });
    expect(consoleError).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).not.toHaveTextContent('secret internal detail');
    consoleError.mockRestore();
  });

  it('quietly resets without an error or a transaction hash when the user cancels the signature', async () => {
    vi.mocked(signWithFreighter).mockRejectedValue(
      new WalletSigningError('user_rejected', 'User declined access')
    );

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.queryByText(/signing with freighter/i)).not.toBeInTheDocument();
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/deposit successful/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/tx-hash/i)).not.toBeInTheDocument();
    expect(sendTransactionMock).not.toHaveBeenCalled();

    vi.mocked(signWithFreighter).mockResolvedValue('signed-xdr');
    submit('25');
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(prepareTransactionMock).toHaveBeenCalledTimes(2);
  });

  it('shows network-switch guidance for a wrong-network wallet error', async () => {
    vi.mocked(signWithFreighter).mockRejectedValue(
      new WalletSigningError('wrong_network', 'Freighter is connected to the wrong network.')
    );

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/switch freighter to the required/i);
    });
    expect(screen.queryByText(/tx-hash/i)).not.toBeInTheDocument();
  });

  it('shows reconnect guidance for a disconnected-wallet error', async () => {
    vi.mocked(signWithFreighter).mockRejectedValue(
      new WalletSigningError('wallet_disconnected', 'Freighter is not allowed to access this account')
    );

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/reconnect freighter/i);
    });
    expect(screen.queryByText(/tx-hash/i)).not.toBeInTheDocument();
  });

  it('keeps an unresolved submitted transaction pending and preserves its hash with a dismiss affordance', async () => {
    sendTransactionMock.mockResolvedValue({ status: 'PENDING', hash: 'tx-hash-still-pending' });
    pollTransactionMock.mockResolvedValue({ status: 'NOT_FOUND' });

    renderModal('deposit');
    submit('25');

    expect(await screen.findByRole('status')).toHaveTextContent('Transaction submitted; confirmation is still pending.');

    expect(screen.getByRole('status')).toHaveTextContent(/tx-hash-st/i);
    expect(screen.getByRole('button', { name: /confirming transaction/i })).toBeDisabled();

    // Verify "Check status later" affordance exists and clicking it dismisses the locked state
    const dismissBtn = screen.getByRole('button', { name: /check status later/i });
    expect(dismissBtn).toBeInTheDocument();

    fireEvent.click(dismissBtn);

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /confirm deposit/i })).toBeInTheDocument();
  });

  it('rolls back the optimistic balance on "Check status later" and ignores a late success', async () => {
    const confirmation = deferred<{ status: string }>();
    pollTransactionMock.mockReturnValue(confirmation.promise);
    const onOptimisticBalanceChange = vi.fn();
    const onTransactionConfirmed = vi.fn();

    renderModal('deposit', { onOptimisticBalanceChange, onTransactionConfirmed });
    submit('25');

    await waitFor(() => expect(pollTransactionMock).toHaveBeenCalledOnce());
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25]]);

    fireEvent.click(screen.getByRole('button', { name: /check status later/i }));

    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25]]);
    expect(screen.queryByRole('button', { name: /confirming transaction/i })).not.toBeInTheDocument();

    confirmation.resolve({ status: 'SUCCESS' });
    await waitFor(() => expect(screen.queryByText(/deposit successful/i)).not.toBeInTheDocument());

    expect(onTransactionConfirmed).not.toHaveBeenCalled();
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25]]);
    expect(screen.getByRole('button', { name: /confirm deposit/i })).toBeInTheDocument();
  });

  it('does not roll back twice or show an error when a dismissed transaction later fails', async () => {
    const confirmation = deferred<{ status: string }>();
    pollTransactionMock.mockReturnValue(confirmation.promise);
    const onOptimisticBalanceChange = vi.fn();
    const onTransactionConfirmed = vi.fn();

    renderModal('withdraw', { onOptimisticBalanceChange, onTransactionConfirmed });
    submit('40', /confirm withdrawal/i);

    await waitFor(() => expect(pollTransactionMock).toHaveBeenCalledOnce());
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[-40]]);

    fireEvent.click(screen.getByRole('button', { name: /check status later/i }));
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[-40], [40]]);

    confirmation.resolve({ status: 'FAILED' });
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());

    expect(onOptimisticBalanceChange.mock.calls).toEqual([[-40], [40]]);
    expect(onTransactionConfirmed).not.toHaveBeenCalled();
  });

  it('does not let a dismissed transaction clobber a newer submission', async () => {
    const firstConfirmation = deferred<{ status: string }>();
    sendTransactionMock
      .mockResolvedValueOnce({ status: 'PENDING', hash: 'tx-hash-first' })
      .mockResolvedValueOnce({ status: 'PENDING', hash: 'tx-hash-second' });
    pollTransactionMock
      .mockReturnValueOnce(firstConfirmation.promise)
      .mockResolvedValueOnce({ status: 'SUCCESS' });
    const onOptimisticBalanceChange = vi.fn();
    const onTransactionConfirmed = vi.fn();

    renderModal('deposit', { onOptimisticBalanceChange, onTransactionConfirmed });
    submit('25');
    await waitFor(() => expect(pollTransactionMock).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole('button', { name: /check status later/i }));
    submit('10');
    expect(await screen.findByText(/deposit successful/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(onTransactionConfirmed).toHaveBeenCalledOnce();
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25], [10]]);

    firstConfirmation.resolve({ status: 'SUCCESS' });
    await waitFor(() => expect(onTransactionConfirmed).toHaveBeenCalledOnce());
    expect(onOptimisticBalanceChange.mock.calls).toEqual([[25], [-25], [10]]);
  });

  it('does not show a transaction hash when the network rejects the submission outright', async () => {
    sendTransactionMock.mockResolvedValue({ status: 'ERROR' });

    renderModal('deposit');
    submit('25');

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Transaction failed. Please try again.');
    });
    expect(screen.queryByText(/tx-hash/i)).not.toBeInTheDocument();
    expect(pollTransactionMock).not.toHaveBeenCalled();
  });
});
