/**
 * One look for every AI chat on the site: the try-without-login page, the
 * Studio assistant and the classic editor's sidebar. A white panel, a title
 * row with a line under it, small bubbles (the person's on the right in the
 * main colour, the AI's on the left in grey) and a slim bordered message box
 * with the send arrow at its end.
 */

/** The title row: icon, name, then whatever sits on the right. */
export const chatHeaderSx = {
  px: 2,
  py: 1.5,
  borderBottom: '1px solid',
  borderColor: 'divider',
  display: 'flex',
  alignItems: 'center',
  gap: 1,
};

/** The scrolling list of messages. */
export const chatListSx = {
  p: 1.5,
};

/** Space between two messages. */
export const CHAT_GAP = 1;

/** One message bubble. `filled` false leaves an AI turn that has no text yet without a bubble. */
export function chatBubbleSx(isUser, filled = true) {
  return {
    px: filled ? 1.5 : 0,
    py: filled ? 1 : 0,
    borderRadius: '12px',
    bgcolor: isUser ? 'primary.main' : (filled ? 'action.hover' : 'transparent'),
    color: isUser ? 'primary.contrastText' : 'text.primary',
    fontSize: 14,
    lineHeight: 1.5,
  };
}

/** The message box: a thin border, no shadow. */
export const chatComposerSx = {
  borderRadius: '14px',
  border: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
  transition: 'border-color 120ms ease',
  '&:focus-within': { borderColor: 'primary.main' },
};

/** The row inside the message box: the text, then the send arrow. */
export const chatComposerRowSx = {
  display: 'flex',
  alignItems: 'flex-end',
  gap: 1,
  p: 1,
  pl: 1.5,
};

/** The text being typed. */
export const chatInputSx = {
  fontSize: 14,
  lineHeight: 1.5,
  p: 0,
  py: 0.5,
};
