import { json } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";

// Loader to handle storefront requests via Shopify App Proxy
export const loader = async ({ request }: LoaderFunctionArgs) => {
  try {
    const { shop } = await authenticate.public.appProxy(request);

    // Fetch the shop's video carousel and its video items
    const carousel = await prisma.videoCarousel.findUnique({
      where: { shop },
      include: {
        videos: {
          orderBy: {
            displayOrder: "asc",
          },
        },
      },
    });

    // If no carousel exists yet, return empty defaults
    if (!carousel) {
      return json({
        success: true,
        settings: {
          heading: "Shop Our Videos",
          headingColor: "#171717",
          autoplay: true,
          loop: true,
          muted: true,
          playIconColor: "#ffffff",
          buttonText: "Add to Cart",
          buttonColor: "#171717",
          buttonTextColor: "#ffffff",
        },
        videos: [],
      });
    }

    // Set CORS and Cache-Control headers to ensure fast loading on the storefront
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
    };

    return json(
      {
        success: true,
        settings: {
          heading: carousel.heading,
          headingColor: carousel.headingColor,
          autoplay: carousel.autoplay,
          loop: carousel.loop,
          muted: carousel.muted,
          playIconColor: carousel.playIconColor,
          buttonText: carousel.buttonText,
          buttonColor: carousel.buttonColor,
          buttonTextColor: carousel.buttonTextColor,
        },
        videos: carousel.videos,
      },
      { headers }
    );
  } catch (error) {
    console.error("App Proxy error:", error);
    return json(
      { success: false, error: "Unauthorized or server error" },
      { status: 401 }
    );
  }
};

// Handle options requests for CORS preflight
export const action = async () => {
  return json(null, {
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
};
