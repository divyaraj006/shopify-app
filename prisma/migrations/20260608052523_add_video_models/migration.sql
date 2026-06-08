-- CreateTable
CREATE TABLE "VideoCarousel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shop" TEXT NOT NULL,
    "heading" TEXT NOT NULL DEFAULT 'Shop Our Videos',
    "headingColor" TEXT NOT NULL DEFAULT '#171717',
    "autoplay" BOOLEAN NOT NULL DEFAULT true,
    "loop" BOOLEAN NOT NULL DEFAULT true,
    "muted" BOOLEAN NOT NULL DEFAULT true,
    "playIconColor" TEXT NOT NULL DEFAULT '#ffffff',
    "buttonText" TEXT NOT NULL DEFAULT 'Add to Cart',
    "buttonColor" TEXT NOT NULL DEFAULT '#171717',
    "buttonTextColor" TEXT NOT NULL DEFAULT '#ffffff',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "VideoItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "carouselId" TEXT NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "shopifyFileId" TEXT,
    "coverImageUrl" TEXT,
    "title" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productHandle" TEXT NOT NULL,
    "productTitle" TEXT NOT NULL,
    "productPrice" TEXT NOT NULL,
    "productImage" TEXT NOT NULL,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "VideoItem_carouselId_fkey" FOREIGN KEY ("carouselId") REFERENCES "VideoCarousel" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "VideoCarousel_shop_key" ON "VideoCarousel"("shop");
