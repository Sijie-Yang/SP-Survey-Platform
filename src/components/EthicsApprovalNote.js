import React from 'react';
import { ethicsApprovalSentence, readEthicsApproval } from '../lib/ethicsPack';

/**
 * The ethics approval the researcher recorded, as one small line at the
 * bottom of every participant page. The platform shows it itself, so it does
 * not depend on the survey having a consent question or on an SP-Scheme page
 * choosing to show it. Renders nothing when no approval is recorded.
 */
export default function EthicsApprovalNote({ surveyJson, language = '', style = {} }) {
  const approval = readEthicsApproval(surveyJson);
  if (!approval) return null;
  return (
    <div
      data-testid="ethics-approval-note"
      style={{ textAlign: 'center', fontSize: 12, lineHeight: 1.4, color: '#5f6368', padding: '6px 16px', ...style }}
    >
      {ethicsApprovalSentence(approval, language || surveyJson?.locale || 'en')}
    </div>
  );
}
