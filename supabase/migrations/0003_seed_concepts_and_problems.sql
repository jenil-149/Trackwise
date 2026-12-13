-- Sprint 1: Initial DSA concept taxonomy and permitted problem catalogue metadata (no copyrighted statements).

INSERT INTO public.concepts (key, name, description)
VALUES
    ('arrays_hashing', 'Arrays & Hashing', 'Hash maps, sets, frequency counting, and prefix structures.'),
    ('two_pointers', 'Two Pointers', 'Converging, parallel, or fast-slow pointer traversals.'),
    ('sliding_window', 'Sliding Window', 'Variable and fixed window invariants over linear sequences.'),
    ('stack', 'Stack & Monotonic Stack', 'LIFO state, bracket matching, and next-greater patterns.'),
    ('binary_search', 'Binary Search', 'Monotonic search spaces and boundary-invariant reasoning.'),
    ('linked_list', 'Linked List', 'In-place pointer rewiring and cycle detection.'),
    ('trees', 'Trees & BST', 'Recursive tree traversals, LCA, and BST invariants.'),
    ('graphs', 'Graphs & Traversal', 'BFS, DFS, topological ordering, and union-find.'),
    ('dynamic_programming', 'Dynamic Programming', 'Subproblem state definition, transitions, and memoization.'),
    ('greedy', 'Greedy Algorithms', 'Locally optimal choice justification and interval scheduling.'),
    ('heap_priority_queue', 'Heaps & Priority Queues', 'Top-K maintenance and event-stream ordering.'),
    ('backtracking', 'Backtracking', 'Decision-tree search with pruning and state restoration.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.problems (provider, external_id, slug, title, difficulty, external_url, metadata)
VALUES
    ('leetcode', '1', 'two-sum', 'Two Sum', 'Easy', 'https://leetcode.com/problems/two-sum/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '121', 'best-time-to-buy-and-sell-stock', 'Best Time to Buy and Sell Stock', 'Easy', 'https://leetcode.com/problems/best-time-to-buy-and-sell-stock/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '3', 'longest-substring-without-repeating-characters', 'Longest Substring Without Repeating Characters', 'Medium', 'https://leetcode.com/problems/longest-substring-without-repeating-characters/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '20', 'valid-parentheses', 'Valid Parentheses', 'Easy', 'https://leetcode.com/problems/valid-parentheses/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '33', 'search-in-rotated-sorted-array', 'Search in Rotated Sorted Array', 'Medium', 'https://leetcode.com/problems/search-in-rotated-sorted-array/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '206', 'reverse-linked-list', 'Reverse Linked List', 'Easy', 'https://leetcode.com/problems/reverse-linked-list/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '102', 'binary-tree-level-order-traversal', 'Binary Tree Level Order Traversal', 'Medium', 'https://leetcode.com/problems/binary-tree-level-order-traversal/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '200', 'number-of-islands', 'Number of Islands', 'Medium', 'https://leetcode.com/problems/number-of-islands/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '322', 'coin-change', 'Coin Change', 'Medium', 'https://leetcode.com/problems/coin-change/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '56', 'merge-intervals', 'Merge Intervals', 'Medium', 'https://leetcode.com/problems/merge-intervals/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '215', 'kth-largest-element-in-an-array', 'Kth Largest Element in an Array', 'Medium', 'https://leetcode.com/problems/kth-largest-element-in-an-array/', '{"source":"curated_seed"}'::jsonb),
    ('leetcode', '78', 'subsets', 'Subsets', 'Medium', 'https://leetcode.com/problems/subsets/', '{"source":"curated_seed"}'::jsonb)
ON CONFLICT (provider, external_id) DO NOTHING;

INSERT INTO public.problem_concepts (problem_id, concept_id, weight)
SELECT p.id, c.id, 1.000
FROM public.problems p
JOIN public.concepts c ON (
    (p.slug = 'two-sum' AND c.key = 'arrays_hashing') OR
    (p.slug = 'best-time-to-buy-and-sell-stock' AND c.key = 'sliding_window') OR
    (p.slug = 'longest-substring-without-repeating-characters' AND c.key = 'sliding_window') OR
    (p.slug = 'valid-parentheses' AND c.key = 'stack') OR
    (p.slug = 'search-in-rotated-sorted-array' AND c.key = 'binary_search') OR
    (p.slug = 'reverse-linked-list' AND c.key = 'linked_list') OR
    (p.slug = 'binary-tree-level-order-traversal' AND c.key = 'trees') OR
    (p.slug = 'number-of-islands' AND c.key = 'graphs') OR
    (p.slug = 'coin-change' AND c.key = 'dynamic_programming') OR
    (p.slug = 'merge-intervals' AND c.key = 'greedy') OR
    (p.slug = 'kth-largest-element-in-an-array' AND c.key = 'heap_priority_queue') OR
    (p.slug = 'subsets' AND c.key = 'backtracking')
)
ON CONFLICT (problem_id, concept_id) DO NOTHING;
