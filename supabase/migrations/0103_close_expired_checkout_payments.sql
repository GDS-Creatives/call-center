-- 0103: close abandoned Stripe Checkout sessions that remained "pending".
--
-- All 18 pending rows were verified against the Stripe API on 2026-12-25:
-- every session is status=expired and payment_status=unpaid, so no money
-- moved and none can complete. Marking them failed removes stale pending
-- rows from the Payments page and keeps "pending" meaningful (only payments
-- that can still complete).
update app.payments
   set status = 'failed'
 where status = 'pending'
   and stripe_session_id in (
    'cs_test_b16qHKmZCTKal4AqNg4H7p70k5NcYPutudDXDimZe6EzGgoB2lGpWUfdmW',
    'cs_test_b1dg7CMLHb5F9e4fu6mYU0EsFyWxt5LGKkDbhdppN0VcS3SHw1PxZdWkjx',
    'cs_test_b1AOMQHacNtVCFODOmcBS7FOJfK8Wh6G6u4yL6OO0jOlWndCFPto2fhrJg',
    'cs_live_b1bIBVrWDVv6D0DFJ8BiG5DAeaq1n8LNVLI82x5qYmpHAxyGHV30n7L4Ws',
    'cs_live_a1mL1DHeOcEdnnBczF65ikE8bnMnZt29JUneHJQ2WgOUruoLBAzGv8w5CX',
    'cs_live_a1vs9JGJg1O3SRSQBwCjPztVwr3dqoVTkGheAfrFF39TaNKFHnfFWfpCoZ',
    'cs_live_a16uSMOJIrciguoel5epEaqyJe7Jyyh3OsW8fJZaPZwjoDPLFbonG39wXh',
    'cs_live_b1I1IpmhpLrrYaX6FPaKC3JgaF728JjtDuEwEIQJOkA91UPOhT1TBUzeGh',
    'cs_live_a1TwVtaayxyg8M4XGfmoCaF35pX00zQWx8XxaBuYITt94XMYIt0eFSs9E0',
    'cs_live_a16x6JHtV0cBd2oJydMUKLgwKHsbxkop8sFXUoCShJ3RiUVayfnhcZQsul',
    'cs_live_a1uFr3RNLFSvIzAmgAXwJKAFHDgIZ4USHGzlBBZ5eGuCPfs0eKokMhdI29',
    'cs_test_b1GoiMq2ZAnK6WLxz8YzGzgroeFzPKtSNYafuDHYrrTxrKDb1zDzVluYnx',
    'cs_test_b1RIrVYS7ROFl5jiCVa2ljFdUPjSjvepJgKYzt76VhylJDf9ikYugfDbTt',
    'cs_test_b1bsEyZSVyp9l2xJWVfMzAdKz5EQCR3FCau8VbTZ3xjXs2ASjSNXki6ec1',
    'cs_test_b1TEFCjF0yvONEvJuhaOcnm4Ut5YCAwm3SCoutEgoiOK3Pi9b5EYV8j8dh',
    'cs_test_a12o3gRq5nMnFPYUox2VwbllY49vYbdoNVBmGF1SJPdVsEIUwgtpVS276c',
    'cs_test_b1zQb2yQcVqemsjMFicgg29zZcgOJuLhQHk37ZT2XxBqSOtBdA6tJVkX9q',
    'cs_test_b08x8dqhTL2zk2rgblUU3vUl14JnrGoPMBYv0Zxal7wSNySlQBY0sDVxZh'
   );
