<script lang="ts">
import { titleSplitConfig } from "../config";
import { splitTitle } from "../utils/title-utils";
import { getPostUrlBySlug } from "../utils/url-utils";

export let sortedPosts: Post[] = [];

interface Post {
	slug: string;
	data: {
		title: string;
		tags: string[];
		category?: string | null;
		published: Date;
	};
}

// 输入已按发表时间倒序排列，Map 保留年份首次出现的顺序。
function groupByYear(posts: Post[]) {
	const grouped = new Map<number, Post[]>();
	for (const post of posts) {
		const year = post.data.published.getFullYear();
		const group = grouped.get(year);
		if (group) group.push(post);
		else grouped.set(year, [post]);
	}
	return Array.from(grouped, ([year, posts]) => ({ year, posts }));
}

$: groups = groupByYear(sortedPosts);

function formatDate(date: Date) {
	const month = (date.getMonth() + 1).toString().padStart(2, "0");
	const day = date.getDate().toString().padStart(2, "0");
	return `${month}-${day}`;
}

function formatTag(tagList: string[]) {
	return tagList.map((t) => `#${t}`).join(" ");
}
</script>

<div id="archive-list" class="card-base px-8 py-6">
    {#each groups as group}
        <div data-archive-year={group.year}>
            <div class="flex flex-row w-full items-center h-[3.75rem]">
                <div class="w-[15%] md:w-[10%] transition text-2xl font-bold text-right text-75">
                    {group.year}
                </div>
                <div class="w-[15%] md:w-[10%]">
                    <div
                            class="h-3 w-3 bg-none rounded-full outline outline-[var(--primary)] mx-auto
                  -outline-offset-[2px] z-50 outline-3"
                    ></div>
                </div>
                <div data-archive-count class="w-[70%] md:w-[80%] transition text-left text-50">
                    {group.posts.length} 篇文章
                </div>
            </div>

            {#each group.posts as post}
                {@const parts = titleSplitConfig.enable ? splitTitle(post.data.title) : null}
                <a
                        href={getPostUrlBySlug(post.slug)}
                        aria-label={post.data.title}
                        data-archive-tags={JSON.stringify(post.data.tags)}
                        data-archive-category={post.data.category || ""}
                        class="group btn-plain !block h-10 w-full rounded-lg hover:text-[initial]"
                >
                    <div class="flex flex-row justify-start items-center h-full">
                        <!-- date -->
                        <div class="w-[15%] md:w-[10%] transition text-sm text-right text-50">
                            {formatDate(post.data.published)}
                        </div>

                        <!-- dot and line -->
                        <div class="w-[15%] md:w-[10%] relative dash-line h-full flex items-center">
                            <div
                                    class="transition-all mx-auto w-1 h-1 rounded group-hover:h-5
                       bg-[oklch(0.5_0.05_250)] group-hover:bg-[var(--primary)]
                       outline outline-4 z-50
                       outline-[var(--card-bg)]
                       group-hover:outline-[var(--btn-plain-bg-hover)]
                       group-active:outline-[var(--btn-plain-bg-active)]"
                            ></div>
                        </div>

                        <!-- post title -->
                        <div
                                class="w-[70%] md:max-w-[65%] md:w-[65%] text-left font-bold
                     group-hover:translate-x-1 transition-all group-hover:text-[var(--primary)]
                     text-75 pr-8 whitespace-nowrap overflow-ellipsis overflow-hidden"
                        >
                            {#if parts}
                                <span class="font-bold">{parts.prefix}</span><span class="font-bold">{parts.separator}</span><span class="font-normal" style="opacity: {titleSplitConfig.opacity}">{parts.suffix}</span>
                            {:else}
                                {post.data.title}
                            {/if}
                        </div>

                        <!-- tag list -->
                        <div
                                class="hidden md:block md:w-[15%] text-left text-sm transition
                     whitespace-nowrap overflow-ellipsis overflow-hidden text-30"
                        >
                            {formatTag(post.data.tags)}
                        </div>
                    </div>
                </a>
            {/each}
        </div>
    {/each}
</div>

<style>
  /* 筛选时覆盖条目上的 Tailwind !block。 */
  #archive-list :global([hidden]) { display: none !important; }
</style>
