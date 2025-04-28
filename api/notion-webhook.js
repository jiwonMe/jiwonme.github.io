import { createHmac, timingSafeEqual } from 'crypto';
import { Client } from '@notionhq/client';
import { Octokit } from '@octokit/rest';

// Initialize Notion client
const notion = new Client({
  auth: process.env.NOTION_API_KEY,
});

// Initialize GitHub client
const octokit = new Octokit({
  auth: process.env.GITHUB_TOKEN,
});

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const notionSignature = req.headers['x-notion-signature'];
  
  // Handle initial verification request from Notion
  if (req.body.verification_token) {
    // For initial verification, just return the token
    return res.status(200).json({ verification_token: req.body.verification_token });
  }
  
  // Validate webhook signature for regular events
  if (!validateNotionSignature(req.body, notionSignature)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }

  try {
    const { type, event_id, payload } = req.body;
    
    // Handle different event types
    if (type === 'page.created' || type === 'page.updated') {
      await handlePageEvent(payload);
    } else if (type === 'database.schema_updated') {
      // You can handle database schema updates if needed
      console.log('Database schema updated:', payload);
    }
    
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Error processing webhook:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

// Validate the Notion webhook signature
function validateNotionSignature(payload, signature) {
  if (!signature) return false;
  
  try {
    const webhookSecret = process.env.WEBHOOK_SECRET;
    const calculatedSignature = `sha256=${createHmac('sha256', webhookSecret)
      .update(JSON.stringify(payload))
      .digest('hex')}`;
    
    return timingSafeEqual(
      Buffer.from(calculatedSignature),
      Buffer.from(signature)
    );
  } catch (error) {
    console.error('Signature validation error:', error);
    return false;
  }
}

// Handle page events (created or updated)
async function handlePageEvent(payload) {
  try {
    const pageId = payload.page.id;
    
    // Get page content from Notion
    const pageData = await notion.pages.retrieve({ page_id: pageId });
    const pageContent = await getPageContent(pageId);
    
    // Check if this is a published article (you can add properties in Notion to control this)
    if (pageData.properties?.Status?.select?.name !== 'Published') {
      console.log('Page is not published, skipping...');
      return;
    }
    
    // Format page content for GitHub Pages
    const formattedContent = formatForGitHub(pageData, pageContent);
    
    // Create or update file in GitHub repo
    await updateGitHubRepo(formattedContent, pageData);
    
    console.log('Successfully processed page:', pageId);
  } catch (error) {
    console.error('Error processing page:', error);
    throw error;
  }
}

// Get page content blocks from Notion
async function getPageContent(pageId) {
  const blocks = [];
  let cursor;
  
  do {
    const response = await notion.blocks.children.list({
      block_id: pageId,
      start_cursor: cursor || undefined,
    });
    
    blocks.push(...response.results);
    cursor = response.next_cursor;
  } while (cursor);
  
  return blocks;
}

// Format Notion content for GitHub Pages
function formatForGitHub(pageData, pageContent) {
  // Extract title
  const title = pageData.properties.Title?.title?.[0]?.plain_text || 'Untitled';
  
  // Extract date
  const dateProperty = pageData.properties.Date?.date?.start || new Date().toISOString().split('T')[0];
  
  // Format frontmatter
  const frontMatter = `---
layout: post
title: "${title}"
date: ${dateProperty}
categories: article
---
`;
  
  // Format content
  let content = '';
  
  for (const block of pageContent) {
    switch (block.type) {
      case 'paragraph':
        content += block.paragraph.rich_text.map(text => text.plain_text).join('') + '\n\n';
        break;
      case 'heading_1':
        content += '# ' + block.heading_1.rich_text.map(text => text.plain_text).join('') + '\n\n';
        break;
      case 'heading_2':
        content += '## ' + block.heading_2.rich_text.map(text => text.plain_text).join('') + '\n\n';
        break;
      case 'heading_3':
        content += '### ' + block.heading_3.rich_text.map(text => text.plain_text).join('') + '\n\n';
        break;
      case 'bulleted_list_item':
        content += '- ' + block.bulleted_list_item.rich_text.map(text => text.plain_text).join('') + '\n';
        break;
      case 'numbered_list_item':
        content += '1. ' + block.numbered_list_item.rich_text.map(text => text.plain_text).join('') + '\n';
        break;
      // Add more block types as needed
    }
  }
  
  return frontMatter + content;
}

// Update GitHub repository with new content
async function updateGitHubRepo(content, pageData) {
  const title = pageData.properties.Title?.title?.[0]?.plain_text || 'Untitled';
  const date = pageData.properties.Date?.date?.start || new Date().toISOString().split('T')[0];
  
  // Create filename: YYYY-MM-DD-title.md
  const slug = title.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, '-');
  const fileName = `${date}-${slug}.md`;
  const filePath = `_posts/${fileName}`;
  
  try {
    // Get the latest commit SHA
    const { data: refData } = await octokit.git.getRef({
      owner: 'jiwonMe',
      repo: 'jiwonme.github.io',
      ref: 'heads/main',
    });
    
    const latestCommitSha = refData.object.sha;
    
    // Check if file exists
    let existingFileSha;
    try {
      const { data: fileData } = await octokit.repos.getContent({
        owner: 'jiwonMe',
        repo: 'jiwonme.github.io',
        path: filePath,
        ref: 'heads/main',
      });
      existingFileSha = fileData.sha;
    } catch (error) {
      // File doesn't exist, that's fine
    }
    
    // Create or update file
    await octokit.repos.createOrUpdateFileContents({
      owner: 'jiwonMe',
      repo: 'jiwonme.github.io',
      path: filePath,
      message: existingFileSha ? `Update article: ${title}` : `Add new article: ${title}`,
      content: Buffer.from(content).toString('base64'),
      sha: existingFileSha,
      branch: 'main',
    });
    
    console.log(`Successfully ${existingFileSha ? 'updated' : 'created'} file: ${filePath}`);
  } catch (error) {
    console.error('Error updating GitHub repo:', error);
    throw error;
  }
} 