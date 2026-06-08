import { useState, useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useFetcher } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

// -------------------------------------------------------------
// LOADER: Fetch active carousel settings and videos
// -------------------------------------------------------------
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  // Fetch or create the single VideoCarousel record for this shop
  let carousel = await prisma.videoCarousel.findUnique({
    where: { shop },
    include: {
      videos: {
        orderBy: {
          displayOrder: "asc",
        },
      },
    },
  });

  if (!carousel) {
    carousel = await prisma.videoCarousel.create({
      data: {
        shop,
      },
      include: {
        videos: {
          orderBy: {
            displayOrder: "asc",
          },
        },
      },
    });
  }

  return { carousel, shop };
};

// -------------------------------------------------------------
// ACTION: Handle operations (update settings, upload, reorder, delete)
// -------------------------------------------------------------
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const formData = await request.formData();
  const intent = formData.get("intent");

  const carousel = await prisma.videoCarousel.findUnique({
    where: { shop },
  });

  if (!carousel) {
    return { success: false, error: "Carousel configuration not found" };
  }

  // 1. UPDATE GENERAL CAROUSEL SETTINGS
  if (intent === "update_settings") {
    const heading = formData.get("heading") as string;
    const headingColor = formData.get("headingColor") as string;
    const autoplay = formData.get("autoplay") === "true";
    const loop = formData.get("loop") === "true";
    const muted = formData.get("muted") === "true";
    const playIconColor = formData.get("playIconColor") as string;
    const buttonText = formData.get("buttonText") as string;
    const buttonColor = formData.get("buttonColor") as string;
    const buttonTextColor = formData.get("buttonTextColor") as string;

    const updatedCarousel = await prisma.videoCarousel.update({
      where: { id: carousel.id },
      data: {
        heading,
        headingColor,
        autoplay,
        loop,
        muted,
        playIconColor,
        buttonText,
        buttonColor,
        buttonTextColor,
      },
    });

    return { success: true, carousel: updatedCarousel };
  }

  // 2. ADD A NEW VIDEO ITEM
  if (intent === "add_video") {
    const title = formData.get("title") as string;
    const videoUrl = formData.get("videoUrl") as string;
    const shopifyFileId = formData.get("shopifyFileId") as string || null;
    const coverImageUrl = formData.get("coverImageUrl") as string || null;
    const productId = formData.get("productId") as string;
    const productHandle = formData.get("productHandle") as string;
    const productTitle = formData.get("productTitle") as string;
    const productPrice = formData.get("productPrice") as string;
    const productImage = formData.get("productImage") as string;

    // Find current max order to append video at the end
    const aggregate = await prisma.videoItem.aggregate({
      where: { carouselId: carousel.id },
      _max: { displayOrder: true },
    });
    const nextOrder = (aggregate._max.displayOrder ?? -1) + 1;

    const newVideo = await prisma.videoItem.create({
      data: {
        carouselId: carousel.id,
        title,
        videoUrl,
        shopifyFileId,
        coverImageUrl,
        productId,
        productHandle,
        productTitle,
        productPrice,
        productImage,
        displayOrder: nextOrder,
      },
    });

    return { success: true, video: newVideo };
  }

  // 3. DELETE A VIDEO ITEM
  if (intent === "delete_video") {
    const videoId = formData.get("id") as string;
    const fileId = formData.get("shopifyFileId") as string;

    await prisma.videoItem.delete({
      where: { id: videoId },
    });

    // Clean up video from Shopify Admin Files library if uploaded via App
    if (fileId && fileId.startsWith("gid://shopify/Video/")) {
      try {
        await admin.graphql(
          `#graphql
          mutation fileDelete($fileIds: [ID!]!) {
            fileDelete(fileIds: $fileIds) {
              deletedFileIds
              userErrors {
                field
                message
              }
            }
          }`,
          {
            variables: {
              fileIds: [fileId],
            },
          }
        );
      } catch (err) {
        console.error("Failed to delete video file in Shopify admin:", err);
      }
    }

    return { success: true };
  }

  // 4. REORDER VIDEOS LIST
  if (intent === "reorder_videos") {
    const idsString = formData.get("ids") as string;
    const ids = JSON.parse(idsString) as string[];

    await prisma.$transaction(
      ids.map((id, index) =>
        prisma.videoItem.update({
          where: { id },
          data: { displayOrder: index },
        })
      )
    );

    return { success: true };
  }

  // 5. STAGED UPLOAD GENERATION FOR FILE UPLOAD
  if (intent === "prepare_upload") {
    const filename = formData.get("filename") as string;
    const fileSize = formData.get("fileSize") as string;
    const mimeType = formData.get("mimeType") as string;

    const response = await admin.graphql(
      `#graphql
      mutation stagedUploadsCreate($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets {
            url
            resourceUrl
            parameters {
              name
              value
            }
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          input: [
            {
              filename,
              fileSize,
              mimeType,
              resource: "VIDEO",
            },
          ],
        },
      }
    );

    const resJson = await response.json();
    const target = resJson.data?.stagedUploadsCreate?.stagedTargets?.[0];
    const errors = resJson.data?.stagedUploadsCreate?.userErrors;

    if (errors && errors.length > 0) {
      return { success: false, error: errors[0].message };
    }

    return { success: true, target };
  }

  // 6. CREATE FILE REGISTER IN SHOPIFY ADMIN
  if (intent === "create_shopify_file") {
    const resourceUrl = formData.get("resourceUrl") as string;
    const filename = formData.get("filename") as string;

    const response = await admin.graphql(
      `#graphql
      mutation fileCreate($files: [FileCreateInput!]!) {
        fileCreate(files: $files) {
          files {
            id
            fileStatus
            alt
          }
          userErrors {
            field
            message
          }
        }
      }`,
      {
        variables: {
          files: [
            {
              alt: filename,
              contentType: "VIDEO",
              originalSource: resourceUrl,
            },
          ],
        },
      }
    );

    const resJson = await response.json();
    const file = resJson.data?.fileCreate?.files?.[0];
    const errors = resJson.data?.fileCreate?.userErrors;

    if (errors && errors.length > 0) {
      return { success: false, error: errors[0].message };
    }

    return { success: true, file };
  }

  // 7. POLL SHOPIFY FOR FILE TRANSCODING/CDN URL
  if (intent === "check_file_status") {
    const fileId = formData.get("fileId") as string;

    const response = await admin.graphql(
      `#graphql
      query getFile($id: ID!) {
        node(id: $id) {
          ... on Video {
            id
            status
            originalSource {
              url
            }
            sources {
              url
              mimeType
              format
            }
          }
        }
      }`,
      {
        variables: { id: fileId },
      }
    );

    const resJson = await response.json();
    const videoNode = resJson.data?.node;

    return { success: true, video: videoNode };
  }

  return { success: false, error: "Unknown action intent" };
};

// -------------------------------------------------------------
// COMPONENT: Merchant Dashboard UI
// -------------------------------------------------------------
export default function Dashboard() {
  const { carousel } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const settingsFetcher = useFetcher();
  const videoFetcher = useFetcher();

  // Form states for new video modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState<"upload" | "url">("upload");
  const [videoUrl, setVideoUrl] = useState("");
  const [, setShopifyFileId] = useState<string | null>(null);

  // Tagged Product State
  const [taggedProduct, setTaggedProduct] = useState<{
    id: string;
    title: string;
    handle: string;
    price: string;
    image: string;
  } | null>(null);

  // File Upload State
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadStatus, setUploadStatus] = useState("");
  const [isUploading, setIsUploading] = useState(false);

  // Settings State (for responsive instant updates)
  const [heading, setHeading] = useState(carousel.heading);
  const [headingColor, setHeadingColor] = useState(carousel.headingColor);
  const [autoplay, setAutoplay] = useState(carousel.autoplay);
  const [loop, setLoop] = useState(carousel.loop);
  const [muted, setMuted] = useState(carousel.muted);
  const [playIconColor, setPlayIconColor] = useState(carousel.playIconColor);
  const [buttonText, setButtonText] = useState(carousel.buttonText);
  const [buttonColor, setButtonColor] = useState(carousel.buttonColor);
  const [buttonTextColor, setButtonTextColor] = useState(carousel.buttonTextColor);

  // Notify user when settings save is successful
  useEffect(() => {
    if (settingsFetcher.data?.success) {
      shopify.toast.show("Settings saved successfully!");
    }
  }, [settingsFetcher.data, shopify]);

  // Notify when a video is deleted or added
  useEffect(() => {
    if (videoFetcher.data?.success) {
      shopify.toast.show("Videos updated!");
      setIsModalOpen(false);
      resetVideoForm();
    }
  }, [videoFetcher.data, shopify]);

  const resetVideoForm = () => {
    setTitle("");
    setVideoUrl("");
    setShopifyFileId(null);
    setTaggedProduct(null);
    setUploadFile(null);
    setUploadStatus("");
    setIsUploading(false);
  };

  // Open Shopify Native Product Picker
  const handleSelectProduct = async () => {
    try {
      const selected = await shopify.resourcePicker({
        type: "product",
        multiple: false,
        action: "select",
      });

      if (selected && selected.length > 0) {
        const p = selected[0];
        setTaggedProduct({
          id: p.id,
          title: p.title,
          handle: p.handle,
          image: p.images?.[0]?.originalSrc || p.featuredImage?.url || "",
          price: p.variants?.[0]?.price || "0.00",
        });
      }
    } catch (err) {
      console.error("Resource picker error:", err);
    }
  };

  // Handle Video Upload Flow
  const handleUploadAndSave = async () => {
    if (!title) {
      alert("Please provide a title for the video");
      return;
    }
    if (!taggedProduct) {
      alert("Please select a product to tag");
      return;
    }

    if (sourceType === "url") {
      if (!videoUrl) {
        alert("Please enter a video URL");
        return;
      }
      submitVideo(videoUrl, null);
      return;
    }

    if (!uploadFile) {
      alert("Please select a video file to upload");
      return;
    }

    setIsUploading(true);
    setUploadStatus("Requesting upload ticket from Shopify...");

    // 1. Prepare Staged Upload
    const prepareData = new FormData();
    prepareData.append("intent", "prepare_upload");
    prepareData.append("filename", uploadFile.name);
    prepareData.append("fileSize", uploadFile.size.toString());
    prepareData.append("mimeType", uploadFile.type);

    const prepRes = await fetch("/app?index", {
      method: "POST",
      body: prepareData,
    });
    const prepJson = await prepRes.json();

    if (!prepJson.success || !prepJson.target) {
      setUploadStatus("Upload preparation failed: " + (prepJson.error || "Unknown error"));
      setIsUploading(false);
      return;
    }

    const { url, resourceUrl, parameters } = prepJson.target;
    setUploadStatus("Uploading file to Shopify CDN...");

    // 2. Upload to S3 Staged Target URL
    const s3Form = new FormData();
    parameters.forEach((param: { name: string; value: string }) => {
      s3Form.append(param.name, param.value);
    });
    s3Form.append("file", uploadFile);

    const s3Res = await fetch(url, {
      method: "POST",
      body: s3Form,
    });

    if (!s3Res.ok) {
      setUploadStatus("CDN Upload failed.");
      setIsUploading(false);
      return;
    }

    setUploadStatus("Registering file in your Shopify admin...");

    // 3. Register File in Shopify Admin
    const registerForm = new FormData();
    registerForm.append("intent", "create_shopify_file");
    registerForm.append("resourceUrl", resourceUrl);
    registerForm.append("filename", uploadFile.name);

    const regRes = await fetch("/app?index", {
      method: "POST",
      body: registerForm,
    });
    const regJson = await regRes.json();

    if (!regJson.success || !regJson.file) {
      setUploadStatus("File registration failed: " + (regJson.error || "Unknown error"));
      setIsUploading(false);
      return;
    }

    const fileId = regJson.file.id;
    setShopifyFileId(fileId);
    setUploadStatus("Shopify is processing your video. Waiting for CDN url...");

    // 4. Poll Shopify for CDN URLs
    let attempts = 0;
    const pollInterval = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        clearInterval(pollInterval);
        setUploadStatus("Video registration timed out. You can save and the video will appear shortly.");
        // Save anyway with original upload url
        submitVideo(resourceUrl, fileId);
        return;
      }

      const pollForm = new FormData();
      pollForm.append("intent", "check_file_status");
      pollForm.append("fileId", fileId);

      const pollRes = await fetch("/app?index", {
        method: "POST",
        body: pollForm,
      });
      const pollJson = await pollRes.json();

      if (pollJson.success && pollJson.video) {
        const video = pollJson.video;
        // Check if Shopify has parsed sources
        if (video.status === "READY" && video.sources && video.sources.length > 0) {
          clearInterval(pollInterval);
          setUploadStatus("Video ready!");
          // Save with the actual CDN link
          const finalUrl = video.sources[0].url;
          submitVideo(finalUrl, fileId);
        } else if (video.status === "FAILED") {
          clearInterval(pollInterval);
          setUploadStatus("Shopify failed to process this video file.");
          setIsUploading(false);
        }
      }
    }, 2000);
  };

  const submitVideo = (finalVideoUrl: string, fileId: string | null) => {
    if (!taggedProduct) return;
    const submitForm = new FormData();
    submitForm.append("intent", "add_video");
    submitForm.append("title", title);
    submitForm.append("videoUrl", finalVideoUrl);
    if (fileId) submitForm.append("shopifyFileId", fileId);
    submitForm.append("productId", taggedProduct.id);
    submitForm.append("productHandle", taggedProduct.handle);
    submitForm.append("productTitle", taggedProduct.title);
    submitForm.append("productPrice", taggedProduct.price);
    submitForm.append("productImage", taggedProduct.image);

    videoFetcher.submit(submitForm, { method: "POST" });
  };

  // Delete Video
  const handleDeleteVideo = (id: string, fileId: string | null) => {
    if (confirm("Are you sure you want to delete this video?")) {
      const delForm = new FormData();
      delForm.append("intent", "delete_video");
      delForm.append("id", id);
      if (fileId) delForm.append("shopifyFileId", fileId);
      videoFetcher.submit(delForm, { method: "POST" });
    }
  };

  // Reordering Videos (Move Up / Down)
  const handleMoveVideo = (index: number, direction: "up" | "down") => {
    const items = [...carousel.videos];
    if (direction === "up" && index > 0) {
      const temp = items[index];
      items[index] = items[index - 1];
      items[index - 1] = temp;
    } else if (direction === "down" && index < items.length - 1) {
      const temp = items[index];
      items[index] = items[index + 1];
      items[index + 1] = temp;
    } else {
      return;
    }

    const reorderForm = new FormData();
    reorderForm.append("intent", "reorder_videos");
    reorderForm.append("ids", JSON.stringify(items.map((i) => i.id)));
    videoFetcher.submit(reorderForm, { method: "POST" });
  };

  return (
    <s-page heading="Shoppable Video Carousel Manager">
      <style>{`
        .dashboard-container {
          display: grid;
          grid-template-columns: 2fr 1fr;
          gap: 24px;
          margin-top: 16px;
        }
        @media (max-width: 900px) {
          .dashboard-container {
            grid-template-columns: 1fr;
          }
        }
        .form-row {
          margin-bottom: 16px;
          display: flex;
          flex-direction: column;
          gap: 6px;
        }
        .form-row label {
          font-weight: 600;
          font-size: 14px;
          color: #303030;
        }
        .form-input {
          padding: 8px 12px;
          border: 1px solid #c9cccf;
          border-radius: 6px;
          font-size: 14px;
          background: #ffffff;
        }
        .form-checkbox-row {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 12px;
        }
        .form-checkbox-row label {
          font-size: 14px;
          font-weight: 500;
          cursor: pointer;
        }
        .video-grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
          gap: 16px;
          margin-top: 16px;
        }
        .video-card {
          border: 1px solid #e1e3e5;
          border-radius: 8px;
          padding: 12px;
          background: #ffffff;
          box-shadow: 0 1px 3px rgba(0,0,0,0.05);
          display: flex;
          flex-direction: column;
          justify-content: space-between;
        }
        .video-preview-box {
          aspect-ratio: 9/16;
          background: #000;
          border-radius: 6px;
          overflow: hidden;
          margin-bottom: 8px;
          position: relative;
        }
        .video-preview-box video {
          width: 100%;
          height: 100%;
          object-fit: cover;
        }
        .video-meta {
          font-size: 13px;
        }
        .video-title {
          font-weight: 700;
          margin-bottom: 4px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .tagged-product-box {
          display: flex;
          align-items: center;
          gap: 8px;
          background: #f6f6f7;
          padding: 6px;
          border-radius: 4px;
          margin-top: 8px;
        }
        .tagged-product-img {
          width: 32px;
          height: 32px;
          object-fit: cover;
          border-radius: 4px;
          background: #fff;
        }
        .tagged-product-title {
          font-size: 11px;
          font-weight: 500;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          flex: 1;
        }
        .card-actions {
          display: flex;
          justify-content: space-between;
          margin-top: 12px;
          border-top: 1px solid #f1f2f4;
          padding-top: 8px;
        }
        .modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background: rgba(0,0,0,0.50);
          display: flex;
          align-items: center;
          justify-content: center;
          z-index: 1000;
        }
        .modal-content {
          background: #ffffff;
          border-radius: 12px;
          width: 90%;
          max-width: 450px;
          padding: 24px;
          box-shadow: 0 10px 25px rgba(0,0,0,0.15);
        }
        .modal-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 16px;
          border-bottom: 1px solid #f1f2f4;
          padding-bottom: 8px;
        }
        .modal-header h3 {
          margin: 0;
          font-size: 18px;
          font-weight: 700;
        }
        .close-btn {
          background: none;
          border: none;
          font-size: 20px;
          cursor: pointer;
          color: #707070;
        }
        .source-tabs {
          display: flex;
          gap: 12px;
          margin-bottom: 16px;
          border-bottom: 1px solid #e1e3e5;
          padding-bottom: 8px;
        }
        .source-tab {
          background: none;
          border: none;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          color: #707070;
          padding-bottom: 4px;
        }
        .source-tab.active {
          color: #171717;
          border-bottom: 2px solid #171717;
        }
        .upload-status {
          font-size: 12px;
          color: #2c6ecb;
          font-weight: 500;
          margin-top: 4px;
        }
      `}</style>

      <div className="dashboard-container">
        {/* LEFT COLUMN: Video items list */}
        <div>
          <s-card>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h2>Carousel Videos ({carousel.videos.length})</h2>
                <p style={{ color: "#707070", fontSize: "13px", marginTop: "4px" }}>
                  Add horizontal scrolling vertical videos. Link them to products for instant shopability.
                </p>
              </div>
              <s-button variant="primary" onClick={() => setIsModalOpen(true)}>
                Add Video
              </s-button>
            </div>

            {carousel.videos.length === 0 ? (
              <div style={{ textAlign: "center", padding: "48px 0" }}>
                <p style={{ fontSize: "16px", color: "#707070" }}>No videos added yet.</p>
                <s-button style={{ marginTop: "12px" }} onClick={() => setIsModalOpen(true)}>
                  Create Your First Video
                </s-button>
              </div>
            ) : (
              <div className="video-grid">
                {carousel.videos.map((vid, index) => (
                  <div key={vid.id} className="video-card">
                    <div>
                      <div className="video-preview-box">
                        <video src={vid.videoUrl} muted playsInline loop />
                      </div>
                      <div className="video-meta">
                        <div className="video-title">{vid.title}</div>
                        <div className="tagged-product-box">
                          {vid.productImage && (
                            <img src={vid.productImage} className="tagged-product-img" alt="" />
                          )}
                          <span className="tagged-product-title">{vid.productTitle}</span>
                        </div>
                      </div>
                    </div>
                    <div className="card-actions">
                      <div style={{ display: "flex", gap: "4px" }}>
                        <s-button
                          variant="tertiary"
                          onClick={() => handleMoveVideo(index, "up")}
                          {...(index === 0 ? { disabled: true } : {})}
                        >
                          ↑
                        </s-button>
                        <s-button
                          variant="tertiary"
                          onClick={() => handleMoveVideo(index, "down")}
                          {...(index === carousel.videos.length - 1 ? { disabled: true } : {})}
                        >
                          ↓
                        </s-button>
                      </div>
                      <s-button
                        variant="tertiary"
                        onClick={() => handleDeleteVideo(vid.id, vid.shopifyFileId)}
                      >
                        Delete
                      </s-button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </s-card>
        </div>

        {/* RIGHT COLUMN: Settings panel */}
        <div>
          <settingsFetcher.Form method="POST">
            <input type="hidden" name="intent" value="update_settings" />
            <s-card>
              <h2>Carousel Style Settings</h2>
              <p style={{ color: "#707070", fontSize: "12px", marginBottom: "16px" }}>
                Customize how your widget displays on your website.
              </p>

              <div className="form-row">
                <label htmlFor="heading">Section Heading</label>
                <input
                  type="text"
                  id="heading"
                  name="heading"
                  className="form-input"
                  value={heading}
                  onChange={(e) => setHeading(e.target.value)}
                />
              </div>

              <div className="form-row">
                <label htmlFor="headingColor">Heading Text Color</label>
                <input
                  type="color"
                  id="headingColor"
                  name="headingColor"
                  className="form-input"
                  style={{ height: "38px", padding: "2px" }}
                  value={headingColor}
                  onChange={(e) => setHeadingColor(e.target.value)}
                />
              </div>

              <div className="form-checkbox-row">
                <input
                  type="checkbox"
                  id="autoplay"
                  name="autoplay"
                  value="true"
                  checked={autoplay}
                  onChange={(e) => setAutoplay(e.target.checked)}
                />
                <input type="hidden" name="autoplay" value={autoplay ? "true" : "false"} />
                <label htmlFor="autoplay">Autoplay videos in list</label>
              </div>

              <div className="form-checkbox-row">
                <input
                  type="checkbox"
                  id="loop"
                  name="loop"
                  value="true"
                  checked={loop}
                  onChange={(e) => setLoop(e.target.checked)}
                />
                <input type="hidden" name="loop" value={loop ? "true" : "false"} />
                <label htmlFor="loop">Loop playback</label>
              </div>

              <div className="form-checkbox-row">
                <input
                  type="checkbox"
                  id="muted"
                  name="muted"
                  value="true"
                  checked={muted}
                  onChange={(e) => setMuted(e.target.checked)}
                />
                <input type="hidden" name="muted" value={muted ? "true" : "false"} />
                <label htmlFor="muted">Mute audio by default</label>
              </div>

              <hr style={{ border: "none", borderTop: "1px solid #e1e3e5", margin: "16px 0" }} />

              <div className="form-row">
                <label htmlFor="playIconColor">Play/Mute Icon Color</label>
                <input
                  type="color"
                  id="playIconColor"
                  name="playIconColor"
                  className="form-input"
                  style={{ height: "38px", padding: "2px" }}
                  value={playIconColor}
                  onChange={(e) => setPlayIconColor(e.target.value)}
                />
              </div>

              <div className="form-row">
                <label htmlFor="buttonText">Product Action Button Text</label>
                <input
                  type="text"
                  id="buttonText"
                  name="buttonText"
                  className="form-input"
                  value={buttonText}
                  onChange={(e) => setButtonText(e.target.value)}
                />
              </div>

              <div className="form-row">
                <label htmlFor="buttonColor">Add to Cart Button Color</label>
                <input
                  type="color"
                  id="buttonColor"
                  name="buttonColor"
                  className="form-input"
                  style={{ height: "38px", padding: "2px" }}
                  value={buttonColor}
                  onChange={(e) => setButtonColor(e.target.value)}
                />
              </div>

              <div className="form-row">
                <label htmlFor="buttonTextColor">Add to Cart Text Color</label>
                <input
                  type="color"
                  id="buttonTextColor"
                  name="buttonTextColor"
                  className="form-input"
                  style={{ height: "38px", padding: "2px" }}
                  value={buttonTextColor}
                  onChange={(e) => setButtonTextColor(e.target.value)}
                />
              </div>

              <s-button variant="primary" type="submit" style={{ width: "100%", marginTop: "8px" }}>
                Save Settings
              </s-button>
            </s-card>
          </settingsFetcher.Form>
        </div>
      </div>

      {/* ADD VIDEO MODAL */}
      {isModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Add Video Item</h3>
              <button className="close-btn" onClick={() => setIsModalOpen(false)}>
                &times;
              </button>
            </div>

            <div className="form-row">
              <label htmlFor="modalVideoTitle">Video Title / Label</label>
              <input
                type="text"
                id="modalVideoTitle"
                placeholder="e.g., Summer Collection Unboxing"
                className="form-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            {/* Video Source Tabs */}
            <div className="source-tabs">
              <button
                className={`source-tab ${sourceType === "upload" ? "active" : ""}`}
                onClick={() => setSourceType("upload")}
              >
                Upload File (Recommended)
              </button>
              <button
                className={`source-tab ${sourceType === "url" ? "active" : ""}`}
                onClick={() => setSourceType("url")}
              >
                Direct Video Link
              </button>
            </div>

            {sourceType === "url" ? (
              <div className="form-row">
                <label htmlFor="modalVideoUrl">Direct Video URL (.mp4)</label>
                <input
                  type="text"
                  id="modalVideoUrl"
                  placeholder="https://example.com/video.mp4"
                  className="form-input"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                />
              </div>
            ) : (
              <div className="form-row">
                <label htmlFor="modalVideoFile">Select Video File</label>
                <input
                  type="file"
                  id="modalVideoFile"
                  accept="video/mp4,video/quicktime"
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  disabled={isUploading}
                />
                {uploadStatus && <div className="upload-status">{uploadStatus}</div>}
              </div>
            )}

            {/* Tagged Product Selector */}
            <div className="form-row" style={{ marginTop: "16px" }}>
              <span style={{ fontWeight: 600, fontSize: "14px", color: "#303030" }}>Tagged Product</span>
              {taggedProduct ? (
                <div className="tagged-product-box" style={{ padding: "8px" }}>
                  <img src={taggedProduct.image} className="tagged-product-img" style={{ width: "40px", height: "40px" }} alt="" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: "12px", fontWeight: "bold", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {taggedProduct.title}
                    </div>
                    <div style={{ fontSize: "11px", color: "#707070" }}>${taggedProduct.price}</div>
                  </div>
                  <s-button variant="tertiary" onClick={handleSelectProduct}>
                    Change
                  </s-button>
                </div>
              ) : (
                <s-button onClick={handleSelectProduct}>Select Shopify Product</s-button>
              )}
            </div>

            <div style={{ display: "flex", gap: "12px", marginTop: "24px", justifyContent: "flex-end" }}>
              <s-button variant="tertiary" onClick={() => setIsModalOpen(false)} disabled={isUploading}>
                Cancel
              </s-button>
              <s-button variant="primary" onClick={handleUploadAndSave} loading={isUploading ? "true" : undefined}>
                Save Video
              </s-button>
            </div>
          </div>
        </div>
      )}
    </s-page>
  );
}
