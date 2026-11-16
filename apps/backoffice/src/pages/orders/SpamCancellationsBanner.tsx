import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@apollo/client';
import { ShieldAlert } from 'lucide-react';
import { SpamCancellationsDocument } from '../../graphql/generated/graphql';
import { formatDateTime } from '../../lib/utils';

/**
 * Possible spam: orders from this order's phone number cancelled or refused for
 * a customer-side reason (unreachable, fake number, cancelled at their request,
 * refused at the door). The backend returns nothing below its threshold.
 */
export const SpamCancellationsBanner: React.FC<{ orderId: string }> = ({ orderId }) => {
  const { data } = useQuery(SpamCancellationsDocument, {
    variables: { orderId },
    fetchPolicy: 'cache-and-network',
  });

  const cancellations = data?.spamCancellations ?? [];
  if (cancellations.length === 0) return null;

  return (
    <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 p-4">
      <p className="flex items-center gap-2 font-medium text-destructive">
        <ShieldAlert className="h-4 w-4" />
        Spam possible : {cancellations.length} commandes de ce numéro annulées ou refusées
      </p>
      <ul className="mt-3 space-y-2">
        {cancellations.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <Link to={`/orders/${c.id}`} className="font-semibold text-foreground hover:text-primary">
              {c.code}
            </Link>
            <span className="text-muted-foreground">{formatDateTime(c.cancelledAt)}</span>
            <span className="text-muted-foreground">{c.reason}</span>
          </li>
        ))}
      </ul>
    </div>
  );
};
