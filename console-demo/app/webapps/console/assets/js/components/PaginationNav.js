/*
 * Copyright (c) 2020-present The Aspectran Project
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { computed } from 'vue';

/**
 * Reusable Bootstrap 5-page-block pagination component matching pagination.html.
 */
export const PaginationNav = {
    props: {
        pageInfo: {
            type: Object,
            default: null
        }
    },
    emits: ['page-change'],
    setup(props, { emit }) {
        const currentPage = computed(() => props.pageInfo?.number || 1);
        const totalPages = computed(() => props.pageInfo?.totalPages || 0);

        const pageNumbers = computed(() => {
            const num = currentPage.value;
            const total = totalPages.value;
            const start = num - ((num - 1) % 5);
            const pages = [];
            for (let i = start; i <= start + 4; i++) {
                if (i <= total) pages.push(i);
            }
            return pages;
        });

        const hasPrevBlock = computed(() => currentPage.value > 5);
        const prevBlockPage = computed(() => {
            const num = currentPage.value;
            return (num % 5 === 1) ? num - 1 : num - 5;
        });

        const lastBlockStart = computed(() => {
            const total = totalPages.value;
            return total - ((total - 1) % 5);
        });

        const hasNextBlock = computed(() => currentPage.value < lastBlockStart.value);
        const nextBlockPage = computed(() => {
            const num = currentPage.value;
            const total = totalPages.value;
            if (num < total - 5) {
                return (num % 5 === 0) ? num + 1 : num + 5;
            }
            return total;
        });

        const go = (page) => {
            if (page < 1 || page > totalPages.value || page === currentPage.value) return;
            emit('page-change', page);
        };

        return {
            currentPage,
            totalPages,
            pageNumbers,
            hasPrevBlock,
            prevBlockPage,
            hasNextBlock,
            nextBlockPage,
            go
        };
    },
    template: `
        <nav v-if="pageInfo && totalPages > 1" class="pagination-container" aria-label="Page navigation">
            <ul class="pagination justify-content-center mt-3 mb-0">
                <li class="page-item" :class="{ disabled: currentPage <= 1 }">
                    <a v-if="currentPage > 1" href="javascript:void(0)" @click.prevent="go(1)" title="First" class="page-link">First</a>
                    <span v-else title="First" class="page-link">First</span>
                </li>

                <li class="page-item" :class="{ disabled: !hasPrevBlock }">
                    <a v-if="hasPrevBlock" href="javascript:void(0)" @click.prevent="go(prevBlockPage)" title="Previous" class="page-link">&laquo;</a>
                    <span v-else title="Previous" class="page-link">&laquo;</span>
                </li>

                <li v-for="p in pageNumbers" :key="p" class="page-item" :class="{ active: currentPage === p }">
                    <a v-if="currentPage !== p" href="javascript:void(0)" @click.prevent="go(p)" class="page-link">{{ p }}</a>
                    <span v-else class="page-link">{{ p }}</span>
                </li>

                <li class="page-item" :class="{ disabled: !hasNextBlock }">
                    <a v-if="hasNextBlock" href="javascript:void(0)" @click.prevent="go(nextBlockPage)" title="Next" class="page-link">&raquo;</a>
                    <span v-else title="Next" class="page-link">&raquo;</span>
                </li>

                <li class="page-item" :class="{ disabled: currentPage >= totalPages }">
                    <a v-if="currentPage < totalPages" href="javascript:void(0)" @click.prevent="go(totalPages)" title="Last" class="page-link">Last</a>
                    <span v-else title="Last" class="page-link">Last</span>
                </li>
            </ul>
        </nav>
    `
};
