import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createOrder, fetchOrderPayment, payOrder, reconcilePayment } from '../api/orderPayment.api';

function readIntent(key) {
  try { return JSON.parse(sessionStorage.getItem(key)) || {}; } catch { return {}; }
}

export function useOrderPayment(userId) {
  const storageKey = `shoply-checkout:${userId}`;
  const [intent, setIntent] = useState(() => readIntent(storageKey));
  const currentIntent = useRef(intent);
  const [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState(Boolean(intent.paymentKey));
  const submitting = useRef(false);
  const queryClient = useQueryClient();
  const key = ['order-payment', userId, intent.orderId];
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => fetchOrderPayment(intent.orderId, signal),
    enabled: Boolean(intent.orderId), retry: false,
  });

  function remember(value) {
    currentIntent.current = value;
    setIntent(value);
    // Store IDs and the order input only. Never persist card tokens or nonces.
    try { sessionStorage.setItem(storageKey, JSON.stringify(value)); } catch { /* Checkout still works in memory. */ }
  }

  function accept(result) {
    queryClient.setQueryData(['order-payment', userId, result.order.id], result);
    void queryClient.invalidateQueries({ queryKey: ['cart', userId] });
    if (result.payment?.status === 'declined') {
      remember({ ...currentIntent.current, paymentKey: undefined });
      setUncertain(false);
    } else {
      setUncertain(['processing', 'unknown'].includes(result.payment?.status));
    }
    return result;
  }

  const mutation = useMutation({
    retry: false,
    onSettled: () => mutation.reset(), // Clear card credentials from mutation variables.
    mutationFn: async ({ input, payment }) => {
      if (submitting.current) return;
      submitting.current = true;
      setMessage('');
      let saved = currentIntent.current;
      try {
        if (!saved.orderId) {
          if (!saved.orderKey) {
            saved = { orderKey: crypto.randomUUID(), input };
            remember(saved);
          }
          const result = await createOrder(saved.input, saved.orderKey);
          saved = { ...saved, orderId: result.order.id };
          remember(saved);
          accept({ order: result.order, payment: null });
        }
        saved = { ...saved, paymentKey: saved.paymentKey || crypto.randomUUID() };
        remember(saved);
        setUncertain(true);
        return accept(await payOrder(saved.orderId, payment, saved.paymentKey));
      } catch (error) {
        if (!saved.orderId && error.status && error.status < 500) remember({});
        setMessage(saved.orderId
          ? 'Payment is not confirmed. Check its status before submitting another payment.'
          : error.message || 'Order creation is not confirmed. Retry to recover the same order.');
        throw error;
      } finally {
        submitting.current = false;
      }
    },
  });
  const checking = useMutation({
    retry: false,
    mutationFn: async () => {
      setMessage('');
      try {
        if (!currentIntent.current.orderId) {
          const saved = currentIntent.current;
          const result = await createOrder(saved.input, saved.orderKey);
          remember({ ...saved, orderId: result.order.id });
          return accept({ order: result.order, payment: null });
        }
        const result = accept(await reconcilePayment(currentIntent.current.orderId));
        if (!result.payment) {
          remember({ ...currentIntent.current, paymentKey: undefined });
          setUncertain(false);
        }
        return result;
      } catch (error) {
        setMessage(error.message || 'Could not check payment. Please try again.');
        throw error;
      }
    },
  });

  return {
    ...query, message, uncertain, hasIntent: Boolean(intent.orderKey), hasOrder: Boolean(intent.orderId),
    busy: mutation.isPending || checking.isPending,
    submit: (input, payment) => mutation.mutateAsync({ input, payment }),
    check: () => checking.mutateAsync(),
    reset: () => { remember({}); setUncertain(false); setMessage(''); },
  };
}
