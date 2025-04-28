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

// Logger function for structured logging
const logger = {
  info: (message, data = {}) => {
    console.log(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message,
      ...data
    }));
  },
  error: (message, error, data = {}) => {
    console.error(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'ERROR',
      message,
      error: error.toString(),
      stack: error.stack,
      ...data
    }));
  },
  warn: (message, data = {}) => {
    console.warn(JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'WARN',
      message,
      ...data
    }));
  },
  debug: (message, data = {}) => {
    if (process.env.DEBUG) {
      console.debug(JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'DEBUG',
        message,
        ...data
      }));
    }
  }
};

export default async function handler(req, res) {
  // Only allow POST requests
  if (req.method !== 'POST') {
    logger.warn('Method not allowed', { method: req.method, ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress });
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const notionSignature = req.headers['x-notion-signature'];
  logger.debug('Received webhook request', { 
    hasSignature: !!notionSignature,
    bodyKeys: Object.keys(req.body)
  });
  
  // Handle initial verification request from Notion
  if (req.body.verification_token) {
    logger.info('Processing verification request from Notion', { 
      verification_token: req.body.verification_token.slice(0, 5) + '...' 
    });
    return res.status(200).json({ verification_token: req.body.verification_token });
  }
  
  // Validate webhook signature for regular events
  if (!validateNotionSignature(req.body, notionSignature)) {
    logger.warn('Invalid signature detected', { ip: req.headers['x-forwarded-for'] || req.socket.remoteAddress });
    return res.status(401).json({ error: 'Invalid signature' });
  }

  try {
    const { type, event_id, payload } = req.body;
    logger.info('Processing webhook event', { type, event_id });
    
    // Handle different event types
    if (type === 'page.created' || type === 'page.updated') {
      logger.info('Handling page event', { type, pageId: payload.page.id });
      await handlePageEvent(payload);
    } else if (type === 'database.schema_updated') {
      logger.info('Database schema updated', { databaseId: payload.database.id });
    } else {
      logger.warn('Unhandled event type', { type, event_id });
    }
    
    logger.info('Successfully processed webhook event', { type, event_id });
    return res.status(200).json({ success: true });
  } catch (error) {
    logger.error('Error processing webhook', error, { 
      eventType: req.body.type,
      eventId: req.body.event_id
    });
    return res.status(500).json({ error: 'Internal server error' });
  }
}

// Validate the Notion webhook signature
function validateNotionSignature(payload, signature) {
  if (!signature) {
    logger.warn('Missing signature header');
    return false;
  }
  
  try {
    const webhookSecret = process.env.WEBHOOK_SECRET;
    const calculatedSignature = `sha256=${createHmac('sha256', webhookSecret)
      .update(JSON.stringify(payload))
      .digest('hex')}`;
    
    const isValid = timingSafeEqual(
      Buffer.from(calculatedSignature),
      Buffer.from(signature)
    );
    
    if (!isValid) {
      logger.warn('Signature validation failed');
    } else {
      logger.debug('Signature validation succeeded');
    }
    
    return isValid;
  } catch (error) {
    logger.error('Signature validation error', error);
    return false;
  }
}

// Handle page events (created or updated)
async function handlePageEvent(payload) {
  try {
    const pageId = payload.page.id;
    logger.debug('Fetching page data from Notion', { pageId });
    
    // Get page content from Notion
    const pageData = await notion.pages.retrieve({ page_id: pageId });
    logger.debug('Retrieved page metadata', { 
      pageId, 
      title: pageData.properties?.Title?.title?.[0]?.plain_text || 'Untitled'
    });
    
    const pageContent = await getPageContent(pageId);
    logger.debug('Retrieved page content', { pageId, blockCount: pageContent.length });
    
    // Check if this is a published article (you can add properties in Notion to control this)
    if (pageData.properties?.Status?.select?.name !== 'Published') {
      logger.info('Page is not published, skipping...', { 
        pageId, 
        status: pageData.properties?.Status?.select?.name 
      });
      return;
    }
    
    // Format page content for GitHub Pages
    logger.debug('Formatting content for GitHub', { pageId });
    const formattedContent = formatForGitHub(pageData, pageContent);
    
    // Create or update file in GitHub repo
    logger.info('Updating GitHub repository', { 
      pageId, 
      title: pageData.properties.Title?.title?.[0]?.plain_text || 'Untitled'
    });
    await updateGitHubRepo(formattedContent, pageData);
    
    logger.info('Successfully processed page', { pageId });
  } catch (error) {
    logger.error('Error processing page', error, { pageId: payload.page.id });
    throw error;
  }
}

// Get page content blocks from Notion
async function getPageContent(pageId) {
  const blocks = [];
  let cursor;
  
  logger.debug('Fetching page content blocks', { pageId });
  
  do {
    logger.debug('Fetching block batch', { pageId, cursor });
    const response = await notion.blocks.children.list({
      block_id: pageId,
      start_cursor: cursor || undefined,
    });
    
    blocks.push(...response.results);
    cursor = response.next_cursor;
    
    logger.debug('Received blocks batch', { 
      pageId, 
      batchSize: response.results.length, 
      hasMore: !!response.next_cursor 
    });
  } while (cursor);
  
  logger.debug('Completed fetching all blocks', { pageId, totalBlocks: blocks.length });
  return blocks;
}

// Format Notion content for GitHub Pages
function formatForGitHub(pageData, pageContent) {
  // Extract title
  const title = pageData.properties.Title?.title?.[0]?.plain_text || 'Untitled';
  
  // Extract date
  const dateProperty = pageData.properties.Date?.date?.start || new Date().toISOString().split('T')[0];
  
  logger.debug('Formatting content for GitHub', { title, date: dateProperty });
  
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
      default:
        logger.debug('Unhandled block type', { type: block.type });
    }
  }
  
  logger.debug('Content formatting completed', { 
    title, 
    contentLength: content.length 
  });
  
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
  
  logger.debug('Preparing GitHub update', { fileName, filePath });
  
  try {
    // Get the latest commit SHA
    logger.debug('Fetching latest commit SHA');
    const { data: refData } = await octokit.git.getRef({
      owner: 'jiwonMe',
      repo: 'jiwonme.github.io',
      ref: 'heads/main',
    });
    
    const latestCommitSha = refData.object.sha;
    logger.debug('Latest commit SHA retrieved', { sha: latestCommitSha });
    
    // Check if file exists
    let existingFileSha;
    try {
      logger.debug('Checking if file already exists', { filePath });
      const { data: fileData } = await octokit.repos.getContent({
        owner: 'jiwonMe',
        repo: 'jiwonme.github.io',
        path: filePath,
        ref: 'heads/main',
      });
      existingFileSha = fileData.sha;
      logger.debug('File exists, will update', { filePath, sha: existingFileSha });
    } catch (error) {
      logger.debug('File does not exist, will create new file', { filePath });
      // File doesn't exist, that's fine
    }
    
    // Create or update file
    const action = existingFileSha ? 'updating' : 'creating';
    logger.info(`${action} file in GitHub`, { filePath, title });
    
    await octokit.repos.createOrUpdateFileContents({
      owner: 'jiwonMe',
      repo: 'jiwonme.github.io',
      path: filePath,
      message: existingFileSha ? `Update article: ${title}` : `Add new article: ${title}`,
      content: Buffer.from(content).toString('base64'),
      sha: existingFileSha,
      branch: 'main',
    });
    
    logger.info(`Successfully ${existingFileSha ? 'updated' : 'created'} file`, { 
      filePath, 
      title 
    });
  } catch (error) {
    logger.error('Error updating GitHub repo', error, { 
      filePath, 
      title 
    });
    throw error;
  }
} 