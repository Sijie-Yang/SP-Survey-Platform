import React, { useEffect, useRef, useState } from 'react';
import { Alert, Box } from '@mui/material';

/**
 * A notice above the study that takes one line: what does not fit is cut with
 * "…", and a click on the words shows all of them (a second click folds them
 * again). The words themselves stay whole in the page, so a screen reader and
 * the browser's search still get the full text.
 *
 * Why (Peter, 2026-12-24): the "next step" notice ran over three lines and
 * pushed the survey down. A notice is a pointer, not a page: the first words
 * say what to do, the rest is there for whoever wants it.
 */
export default function OneLineAlert({ children, sx, ...rest }) {
  const [open, setOpen] = useState(false);
  const words = useRef(null);
  // The whole text on hover while it is cut.
  useEffect(() => {
    if (words.current) words.current.title = open ? '' : words.current.textContent;
  });
  const toggle = () => setOpen((was) => !was);
  return (
    <Alert {...rest} sx={{ py: 0, alignItems: 'center', '& .MuiAlert-message': { minWidth: 0, flex: 1 }, '& .MuiAlert-action': { pt: 0, alignItems: 'center' }, ...sx }}>
      <Box
        ref={words}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={toggle}
        onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggle(); } }}
        data-testid="one-line-words"
        sx={{ cursor: 'pointer', ...(open ? {} : { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }) }}
      >
        {children}
      </Box>
    </Alert>
  );
}
