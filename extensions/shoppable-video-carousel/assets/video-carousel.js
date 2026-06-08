document.addEventListener("DOMContentLoaded", () => {
  initShoppableVideoCarousels();
});

function initShoppableVideoCarousels() {
  const wrappers = document.querySelectorAll(".shoppable-video-carousel-wrapper");

  wrappers.forEach((wrapper) => {
    const blockId = wrapper.getAttribute("data-block-id");
    const shop = wrapper.getAttribute("data-shop");
    const track = document.getElementById(`svc-track-${blockId}`);
    const prevBtn = document.getElementById(`svc-prev-${blockId}`);
    const nextBtn = document.getElementById(`svc-next-${blockId}`);
    const container = document.getElementById(`svc-container-${blockId}`);

    if (!track) return;

    // Fetch videos from the App Proxy endpoint
    fetch(`/apps/shoppable-videos/api/videos?shop=${shop}`)
      .then((res) => {
        if (!res.ok) throw new Error("Network response error");
        return res.json();
      })
      .then((data) => {
        if (!data.success || !data.videos || data.videos.length === 0) {
          wrapper.style.display = "none"; // Hide if empty
          return;
        }

        renderCarousel(data.videos, data.settings, blockId, track, prevBtn, nextBtn, container);
      })
      .catch((err) => {
        console.error("Failed to load shoppable video carousel:", err);
        track.innerHTML = '<div style="font-size: 13px; color: #8c9196; padding: 16px;">Failed to load videos.</div>';
      });
  });
}

function renderCarousel(videos, settings, blockId, track, prevBtn, nextBtn, container) {
  track.innerHTML = ""; // Clear loading spinner

  // 1. Generate Video Card HTML
  videos.forEach((video, index) => {
    const card = document.createElement("div");
    card.className = "svc-item-card";
    card.setAttribute("data-index", index);

    // Build card contents
    card.innerHTML = `
      <video class="svc-card-video" src="${video.videoUrl}" loop muted playsinline preload="metadata"></video>
      <div class="svc-card-overlay">
        <button class="svc-card-play-btn" style="color: ${settings.playIconColor || '#ffffff'}">
          <svg viewBox="0 0 24 24" width="16" height="16">
            <path d="M8 5v14l11-7z" fill="currentColor"/>
          </svg>
        </button>
        <div class="svc-card-info">
          <p class="svc-card-title">${escapeHTML(video.title)}</p>
          <div class="svc-card-tag">🛍️ Buy Item</div>
        </div>
      </div>
    `;

    // Open detail modal on click
    card.addEventListener("click", () => {
      openVideoModal(videos, index, settings, blockId);
    });

    track.appendChild(card);
  });

  // 2. Setup Thumbnail Autoplay on Hover/Scroll (IntersectionObserver)
  if (settings.autoplay) {
    const videoObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const video = entry.target.querySelector("video");
          if (!video) return;

          if (entry.isIntersecting) {
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        });
      },
      { threshold: 0.6 }
    );

    track.querySelectorAll(".svc-item-card").forEach((card) => {
      videoObserver.observe(card);
    });
  }

  // 3. Carousel Scrolling Navigation Controls
  if (prevBtn && nextBtn) {
    const scrollAmount = 300;
    
    // Check if scrolling is needed
    const checkScrollLimit = () => {
      prevBtn.disabled = container.scrollLeft <= 0;
      nextBtn.disabled = container.scrollLeft + container.clientWidth >= container.scrollWidth - 5;
    };

    prevBtn.addEventListener("click", () => {
      container.scrollBy({ left: -scrollAmount, behavior: "smooth" });
    });

    nextBtn.addEventListener("click", () => {
      container.scrollBy({ left: scrollAmount, behavior: "smooth" });
    });

    container.addEventListener("scroll", checkScrollLimit);
    window.addEventListener("resize", checkScrollLimit);
    setTimeout(checkScrollLimit, 500); // Initial check
  }
}

// -------------------------------------------------------------
// FULLSCREEN VIDEO MODAL CONTROLLER
// -------------------------------------------------------------
let activeVideoIndex = 0;
let modalVideosList = [];

function openVideoModal(videos, startIndex, settings, blockId) {
  modalVideosList = videos;
  activeVideoIndex = startIndex;

  const modal = document.getElementById(`svc-modal-${blockId}`);
  const backdrop = document.getElementById(`svc-backdrop-${blockId}`);
  const closeBtn = document.getElementById(`svc-close-btn-${blockId}`);
  const videoPlayer = document.getElementById(`svc-modal-video-${blockId}`);
  const playOverlay = document.getElementById(`svc-play-overlay-${blockId}`);
  const muteBtn = document.getElementById(`svc-mute-btn-${blockId}`);

  if (!modal || !videoPlayer) return;

  // Show Modal
  modal.style.display = "flex";
  document.body.style.overflow = "hidden"; // Prevent background scroll

  // Load and play selected video
  loadModalVideo(activeVideoIndex, settings, blockId);

  // Video click toggle (Play/Pause)
  const togglePlay = () => {
    if (videoPlayer.paused) {
      videoPlayer.play().catch(() => {});
      playOverlay.classList.remove("active");
    } else {
      videoPlayer.pause();
      playOverlay.classList.add("active");
    }
  };

  videoPlayer.onclick = togglePlay;

  // Toggle Mute Audio
  muteBtn.onclick = () => {
    videoPlayer.muted = !videoPlayer.muted;
    updateMuteIcons(videoPlayer.muted, blockId);
  };

  // Close Modal Events
  const closeModal = () => {
    videoPlayer.pause();
    videoPlayer.src = "";
    modal.style.display = "none";
    document.body.style.overflow = "";
    cleanupEvents();
  };

  const cleanupEvents = () => {
    backdrop.onclick = null;
    closeBtn.onclick = null;
    videoPlayer.onclick = null;
    muteBtn.onclick = null;
  };

  backdrop.onclick = closeModal;
  closeBtn.onclick = closeModal;
}

function loadModalVideo(index, settings, blockId) {
  const videoData = modalVideosList[index];
  const videoPlayer = document.getElementById(`svc-modal-video-${blockId}`);
  const titleOverlay = document.getElementById(`svc-video-title-overlay-${blockId}`);
  const playOverlay = document.getElementById(`svc-play-overlay-${blockId}`);

  if (!videoPlayer || !videoData) return;

  // 1. Set video source and configure playback settings
  videoPlayer.src = videoData.videoUrl;
  videoPlayer.loop = settings.loop;
  videoPlayer.muted = settings.muted;

  titleOverlay.textContent = videoData.title;
  playOverlay.classList.remove("active");

  updateMuteIcons(settings.muted, blockId);

  videoPlayer.play()
    .then(() => {
      // In chrome/Safari autoplaying with sound can be blocked. Fallback to muted if blocked.
      if (videoPlayer.paused && !videoPlayer.muted) {
        videoPlayer.muted = true;
        updateMuteIcons(true, blockId);
        videoPlayer.play().catch((err) => console.log("Video play failed:", err));
      }
    })
    .catch((err) => {
      console.log("Autoplay blocked, waiting for user click:", err);
      playOverlay.classList.add("active");
    });

  // 2. Fetch and render Product details dynamically
  loadProductDetails(videoData.productHandle, settings, blockId);
}

function loadProductDetails(handle, settings, blockId) {
  const prodImg = document.getElementById(`svc-prod-img-${blockId}`);
  const prodTitle = document.getElementById(`svc-prod-title-${blockId}`);
  const prodPrice = document.getElementById(`svc-prod-price-${blockId}`);
  const cartBtn = document.getElementById(`svc-cart-btn-${blockId}`);
  const prodLink = document.getElementById(`svc-prod-link-${blockId}`);
  const variantInput = document.getElementById(`svc-variant-id-${blockId}`);
  const cartForm = document.getElementById(`svc-add-to-cart-form-${blockId}`);

  if (!prodTitle) return;

  // Display initial cached layout details while fetching
  prodTitle.textContent = "Loading product...";
  cartBtn.disabled = true;

  // Fetch live storefront product JSON details (handles currency conversion and live stock)
  fetch(`/products/${handle}.js`)
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load product details");
      return res.json();
    })
    .then((product) => {
      // 1. Update UI Elements
      prodTitle.textContent = product.title;
      prodImg.src = product.featured_image || "";
      prodImg.alt = product.title;
      prodLink.href = `/products/${handle}`;

      // Format price based on cents
      const formattedPrice = formatMoney(product.price, window.Shopify?.currency?.active || "USD");
      prodPrice.textContent = formattedPrice;

      // 2. Find first available variant
      const availableVariant = product.variants.find((v) => v.available);

      if (availableVariant) {
        variantInput.value = availableVariant.id;
        
        // Reset Cart Button Style
        cartBtn.textContent = settings.buttonText || "Add to Cart";
        cartBtn.disabled = false;
        cartBtn.className = "svc-add-to-cart-btn";
        cartBtn.style.backgroundColor = settings.buttonColor || "#171717";
        cartBtn.style.color = settings.buttonTextColor || "#ffffff";
      } else {
        cartBtn.textContent = "Sold Out";
        cartBtn.disabled = true;
        cartBtn.style.backgroundColor = "#e1e3e5";
        cartBtn.style.color = "#8c9196";
      }

      // 3. Attach Ajax Add to Cart Form Handler
      cartForm.onsubmit = (e) => {
        e.preventDefault();
        handleAddToCart(cartForm, cartBtn);
      };
    })
    .catch((err) => {
      console.error(err);
      prodTitle.textContent = "Product Unavailable";
      prodPrice.textContent = "";
      cartBtn.textContent = "Unavailable";
      cartBtn.disabled = true;
    });
}

function handleAddToCart(form, button) {
  button.disabled = true;
  button.textContent = "Adding...";

  const formData = new FormData(form);

  fetch("/cart/add.js", {
    method: "POST",
    body: formData,
  })
    .then((res) => {
      if (!res.ok) throw new Error("Failed to add variant to cart");
      return res.json();
    })
    .then((item) => {
      button.textContent = "Added to Cart ✓";
      button.classList.add("svc-added-success");
      button.style.backgroundColor = "#108043"; // Success green

      // Trigger standard Shopify theme updates (cart drawer open, cart bubble count update)
      document.dispatchEvent(new CustomEvent("cart:updated", {
        detail: { item },
      }));

      // Fallback: reload page after 1.5s if the theme doesn't support AJAX drawers to show updated items
      // (Modern Shopify OS 2.0 themes listen to Ajax API changes automatically).
      setTimeout(() => {
        button.textContent = "Add to Cart";
        button.classList.remove("svc-added-success");
        button.disabled = false;
        button.style.backgroundColor = ""; // Reset to CSS rule
      }, 2000);
    })
    .catch((err) => {
      console.error("Cart error:", err);
      button.textContent = "Failed to Add";
      setTimeout(() => {
        button.disabled = false;
        button.textContent = "Add to Cart";
      }, 2000);
    });
}

// -------------------------------------------------------------
// HELPER UTILITY FUNCTIONS
// -------------------------------------------------------------
function updateMuteIcons(isMuted, blockId) {
  const muteIconOn = document.querySelector(`#svc-mute-btn-${blockId} .svc-mute-svg-on`);
  const muteIconOff = document.querySelector(`#svc-mute-btn-${blockId} .svc-mute-svg-off`);
  if (!muteIconOn || !muteIconOff) return;

  if (isMuted) {
    muteIconOn.style.display = "none";
    muteIconOff.style.display = "block";
  } else {
    muteIconOn.style.display = "block";
    muteIconOff.style.display = "none";
  }
}

function formatMoney(cents, currency) {
  return new Intl.NumberFormat(window.navigator.language || "en-US", {
    style: "currency",
    currency: currency,
  }).format(cents / 100);
}

function escapeHTML(str) {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}
