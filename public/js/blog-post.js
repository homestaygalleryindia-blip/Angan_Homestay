
async function loadBlogPost() {
    const container = document.getElementById("blogPost");

    const params = new URLSearchParams(window.location.search);
    const blogId = params.get("id");

    if (!blogId) {
        container.innerHTML = `
            <h1>Blog post not found.</h1>
            <a href="/blog.html">← Back to Blog</a>
        `;
        return;
    }

    try {
        const response = await fetch(
            `/api/blogs/${encodeURIComponent(blogId)}`
        );

        if (!response.ok) {
            throw new Error("Blog post not found.");
        }

        const blog = await response.json();

        document.title = `${blog.title} — HomeStay Gallery`;

        // Collect the cover photo and all gallery photos.
        const blogImages = [
            ...new Set([
                ...(blog.coverImage ? [blog.coverImage] : []),
                ...(Array.isArray(blog.images) ? blog.images : [])
            ])
        ].filter(url => typeof url === "string" && url.trim());

        container.innerHTML = `
            

            ${blogImages.length > 0
                ? `
                        
<div class="blog-photo-gallery">
    ${blogImages.map((url, index) => `
        <img
            src="${escapeBlogText(url)}"
            alt="${escapeBlogText(blog.title)} photo ${index + 1}"
            class="blog-gallery-image"
        >
    `).join("")}
</div>

                    `
                : ""
            }

            <p class="blog-category">
                ${escapeBlogText(blog.category || "Travel")}
            </p>

            <h1>
                ${escapeBlogText(blog.title)}
            </h1>

            <p class="blog-date">
                ${new Date(blog.createdAt).toLocaleDateString()}
            </p>

            ${blog.summary
                ? `
                        <p class="blog-summary">
                            ${escapeBlogText(blog.summary)}
                        </p>
                    `
                : ""
            }

            <div class="blog-post-content">
                ${blog.content}
            </div>
        `;

    } catch (error) {
        console.error("Blog post error:", error);

        container.innerHTML = `
            <h1>Blog post not found.</h1>
            <p>
                This blog post may have been removed or is no longer published.
            </p>
            <a href="/blog.html">← Back to Blog</a>
        `;
    }
}



function escapeBlogText(value) {

    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}


document.addEventListener("DOMContentLoaded", () => {
    loadBlogPost();
});